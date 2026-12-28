import { getMongoDb } from '@/lib/db/mongoose';
import { LEGAL } from '@/lib/legal/info';
import { db } from '@/lib/mongodb/db-client';
import { isTestAccount } from '@/lib/people/visibility';
import { MEMBER_STATUS } from '@/models/workspace';

import type { HiringSource, LogEntry } from './types';

/*
 * The hiring company: the company someone was hired through. Their pay,
 * claims, payslips and letters are linked to it whether or not they are
 * (still) a member of it, so an owner can hire everyone through one company,
 * move them into another for the day's work, and still pay them from the
 * first.
 *
 * It is, in order:
 *   picked      the company an owner picked for them (PayHiring, by user id)
 *   onboarding  the company of their latest onboarding that was not ended
 *   default     the portal's own company (the one named LEGAL.operator)
 * The last two only hold for real, active people who work in some company;
 * a picked one holds until it is changed.
 */

export interface HiringDoc {
  _id: string;
  companyId: string;
  log: LogEntry[];
  updatedAt: string;
  updatedByName: string | null;
}

export interface Hiring {
  companyId: string;
  source: HiringSource;
}

async function links() {
  const mongo = await getMongoDb();
  return mongo.collection<HiringDoc>('PayHiring');
}

let operator: { id: string | null; at: number } | null = null;

/** The portal's own company: where people are hired unless said otherwise. */
export async function defaultHiringCompanyId(): Promise<string | null> {
  if (operator && Date.now() - operator.at < 5 * 60 * 1000) return operator.id;
  const named: any[] = await db.company.findMany({
    where: { name: LEGAL.operator },
  });
  const own = named
    .filter((c) => !c.isPersonal)
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  operator = { id: own[0]?.id ?? null, at: Date.now() };
  return operator.id;
}

const isActive = (u: any) => !u?.status || u.status === 'ACTIVE';

/**
 * The hiring company of each of these people who has one. `working`, when
 * the caller already knows it, is who of them is in some work company.
 */
export async function hiringCompaniesOf(
  userIds: string[],
  working?: Set<string>,
): Promise<Map<string, Hiring>> {
  const ids = Array.from(new Set(userIds.filter(Boolean)));
  const out = new Map<string, Hiring>();
  if (!ids.length) return out;
  const [picked, fallback, users, hires] = await Promise.all([
    (await links()).find({ _id: { $in: ids } }).toArray(),
    defaultHiringCompanyId(),
    db.user.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        status: true,
        isTestAccount: true,
        demoSeed: true,
        email: true,
      },
    }) as Promise<any[]>,
    db.onboarding.findMany({ where: { userId: { in: ids } } }) as Promise<
      any[]
    >,
  ]);
  for (const p of picked)
    out.set(p._id, { companyId: p.companyId, source: 'picked' });

  const rest = ids.filter((id) => !out.has(id));
  if (!rest.length) return out;
  const atWork = working ?? (await workingPeople(rest));
  const real = new Set(
    users.filter((u) => isActive(u) && !isTestAccount(u)).map((u) => u.id),
  );
  // Their latest onboarding that was not ended.
  const hiredBy = new Map<string, { companyId: string; at: string }>();
  for (const h of hires) {
    if (!h.userId || h.step === 'ENDED' || !h.companyId) continue;
    const at = String(h.createdAt ?? '');
    const seen = hiredBy.get(h.userId);
    if (!seen || at > seen.at)
      hiredBy.set(h.userId, { companyId: h.companyId, at });
  }
  for (const id of rest) {
    if (!real.has(id) || !atWork.has(id)) continue;
    const hired = hiredBy.get(id);
    if (hired)
      out.set(id, { companyId: hired.companyId, source: 'onboarding' });
    else if (fallback) out.set(id, { companyId: fallback, source: 'default' });
  }
  return out;
}

/** Someone's hiring company, if they have one. */
export async function hiringCompanyOf(userId: string) {
  return (await hiringCompaniesOf([userId])).get(userId) ?? null;
}

/** Who of these people is an active member of a company that isn't Personal. */
async function workingPeople(userIds?: string[]) {
  const members: any[] = await db.companyMember.findMany({
    where: userIds
      ? { userId: { in: userIds }, status: MEMBER_STATUS.ACTIVE }
      : { status: MEMBER_STATUS.ACTIVE },
  });
  const companyIds = Array.from(new Set(members.map((m) => m.companyId)));
  const companies: any[] = companyIds.length
    ? await db.company.findMany({ where: { id: { in: companyIds } } })
    : [];
  const work = new Set(
    companies.filter((c) => !c.isPersonal).map((c) => c.id as string),
  );
  return new Set<string>(
    members.filter((m) => work.has(m.companyId)).map((m) => m.userId),
  );
}

/**
 * Everyone hired through the company, members of it or not, with how each
 * came to be (see the top of the file).
 */
export async function hiredThrough(
  companyId: string,
): Promise<Map<string, HiringSource>> {
  const [picked, hires, fallback] = await Promise.all([
    (await links()).find({ companyId }).toArray(),
    db.onboarding.findMany({ where: { companyId } }) as Promise<any[]>,
    defaultHiringCompanyId(),
  ]);
  const candidates = new Set<string>(picked.map((p) => p._id));
  for (const h of hires)
    if (h.userId && h.step !== 'ENDED') candidates.add(h.userId);
  // The portal's own company is the hiring company of anyone at work who
  // was not hired elsewhere.
  const working = await workingPeople();
  if (fallback && fallback === companyId)
    working.forEach((id) => candidates.add(id));
  const resolved = await hiringCompaniesOf(Array.from(candidates), working);
  const out = new Map<string, HiringSource>();
  resolved.forEach((h, id) => {
    if (h.companyId === companyId) out.set(id, h.source);
  });
  return out;
}

/** Picks someone's hiring company; `byName` is who picked it. */
export async function saveHiringCompany(
  userId: string,
  companyId: string,
  actor: { id: string; name?: string | null },
  note: string,
) {
  const at = new Date().toISOString();
  await (
    await links()
  ).updateOne(
    { _id: userId },
    {
      $set: { companyId, updatedAt: at, updatedByName: actor.name ?? null },
      $push: {
        log: {
          at,
          byUserId: actor.id,
          byName: actor.name ?? null,
          text: note,
        },
      },
    },
    { upsert: true },
  );
}
