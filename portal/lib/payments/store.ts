import { ObjectId } from 'mongodb';

import { getMongoDb } from '@/lib/db/mongoose';
import { db } from '@/lib/mongodb/db-client';
import type { SessionUser } from '@/lib/permissions/server';
import { MEMBER_STATUS } from '@/models/workspace';

import { hiredThrough, type Hiring, hiringCompaniesOf } from './hiring';
import {
  type BankDetails,
  type ClaimKind,
  type ClaimStatus,
  type LogEntry,
  type PayCycle,
  type PaymentKind,
  type PaymentLine,
  type PaymentStatus,
  type PaymentView,
  type PayMethod,
  type PayRate,
  slipTitle,
} from './types';

/*
 * Payments in MongoDB (see ./types for what each holds):
 *   PayProfile    { companyId, userId } is unique
 *   Payment       { companyId, key } is unique: `pay:<userId>:<periodStart>`
 *                 for pay periods, `trial:<onboardingId>` for trial pay,
 *                 `claim:<claimId>` for a claim, `once:<id>` for a one-off
 *   PayClaim      a reimbursement or other payment someone asked for
 *   PaySettings   one per company: who gets the Monday payments task
 *   PayBank       one per person (by user id): PAN, bank account and UPI
 *   PayHiring     one per person an owner picked a hiring company for
 *                 (./hiring)
 */

export class PaymentError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface ProfileDoc {
  _id: ObjectId;
  companyId: string;
  userId: string;
  paid: boolean;
  cycle: PayCycle;
  payDay: number;
  startDate: string;
  endDate: string | null;
  rates: PayRate[];
  currency: string;
  method: PayMethod | null;
  note: string | null;
  trackFrom: string;
  log: LogEntry[];
  createdAt: string;
  updatedAt: string;
  updatedById: string;
}

export interface PaymentDoc {
  _id: ObjectId;
  companyId: string;
  key: string;
  kind: PaymentKind;
  userId: string | null;
  name: string;
  label: string;
  periodStart: string | null;
  periodEnd: string | null;
  dueOn: string;
  currency: string;
  base: number;
  baseNote: string | null;
  lines: PaymentLine[];
  total: number;
  status: PaymentStatus;
  paid: {
    on: string;
    method: PayMethod | null;
    reference: string | null;
    byUserId: string;
    byName: string | null;
    at: string;
  } | null;
  skipped: {
    reason: string;
    byUserId: string;
    byName: string | null;
    at: string;
  } | null;
  /** For trial pay: the onboarding record it came from. */
  onboardingId?: string | null;
  /** For a claim's payment: the claim. */
  claimId?: string | null;
  /** Its payslip or receipt, frozen when it was marked paid. */
  slip?: SlipSnapshot | null;
  log: LogEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface ClaimDoc {
  _id: ObjectId;
  companyId: string;
  userId: string;
  name: string;
  kind: ClaimKind;
  title: string;
  note: string | null;
  amount: number;
  currency: string;
  spentOn: string | null;
  bill: { key: string; name: string; type: string; size: number } | null;
  status: ClaimStatus;
  approvedAmount: number | null;
  /** Why the approved amount differs from what was asked; they see it. */
  approveNote?: string | null;
  decided: { userId: string; name: string | null; at: string } | null;
  declineReason: string | null;
  paymentId: string | null;
  log: LogEntry[];
  createdAt: string;
  updatedAt: string;
}

/** What a payslip says beyond the payment itself, as it was on the day. */
export interface SlipSnapshot {
  number: string;
  madeAt: string;
  company: { name: string };
  person: {
    name: string;
    title: string | null;
    email: string | null;
    pan: string | null;
    payTo: string | null;
  };
  /** Pay this financial year (April to March) up to and including this one. */
  yearToDate: { from: string; total: number } | null;
  emailedAt?: string | null;
}

/** One person's bank details, kept once for all their companies. */
export interface BankDoc extends BankDetails {
  _id: string;
  log: LogEntry[];
  updatedAt: string;
  updatedByName: string | null;
}

export interface SettingsDoc {
  _id: string;
  /** Who gets the Monday payments task. Unset: the company's first owner. */
  mondayTaskUserId: string | null;
  updatedAt: string;
}

let indexed = false;

export async function collections() {
  const mongo = await getMongoDb();
  const profiles = mongo.collection<ProfileDoc>('PayProfile');
  const payments = mongo.collection<PaymentDoc>('Payment');
  const claims = mongo.collection<ClaimDoc>('PayClaim');
  const settings = mongo.collection<SettingsDoc>('PaySettings');
  const banks = mongo.collection<BankDoc>('PayBank');
  if (!indexed) {
    indexed = true;
    await Promise.all([
      profiles.createIndex({ companyId: 1, userId: 1 }, { unique: true }),
      payments.createIndex({ companyId: 1, key: 1 }, { unique: true }),
      payments.createIndex({ companyId: 1, status: 1, dueOn: 1 }),
      payments.createIndex({ userId: 1, dueOn: -1 }),
      claims.createIndex({ companyId: 1, status: 1, createdAt: -1 }),
      claims.createIndex({ userId: 1, createdAt: -1 }),
    ]).catch((e) => {
      indexed = false;
      console.error('Payment indexes', e);
    });
  }
  return { profiles, payments, claims, settings, banks };
}

export const nowIso = () => new Date().toISOString();

export const logEntry = (
  actor: Pick<SessionUser, 'id' | 'name'> | null,
  text: string,
): LogEntry => ({
  at: nowIso(),
  byUserId: actor?.id ?? null,
  byName: actor?.name ?? null,
  text,
});

export const totalOf = (base: number, lines: PaymentLine[]) =>
  Math.round(base + lines.reduce((s, l) => s + l.amount, 0));

export const asText = (v: unknown, max = 500) =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;

export const asAmount = (v: unknown) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 0 && n <= 100_000_000 ? n : null;
};

export const toObjectId = (id: unknown) =>
  typeof id === 'string' && ObjectId.isValid(id) ? new ObjectId(id) : null;

/* ------------------------------- people list ------------------------------ */

export interface Person {
  userId: string;
  name: string;
  avatar: string | null;
  title: string | null;
  isOwner: boolean;
  /** When they joined the company, to find its first owner. */
  joinedAt: string;
  /** False for someone hired through the company who isn't a member of it. */
  member: boolean;
  /** The company they were hired through (./hiring), when they have one. */
  hiring: Hiring | null;
}

/**
 * The people a company pays, by name: its active, real members, and those
 * hired through it who aren't members of it (./hiring), whose pay, claims
 * and payslips stay with it.
 */
export async function companyPeople(companyId: string): Promise<Person[]> {
  const [members, hired] = await Promise.all([
    db.companyMember.findMany({
      where: { companyId, status: MEMBER_STATUS.ACTIVE },
    }) as Promise<any[]>,
    hiredThrough(companyId),
  ]);
  const memberIds = new Set<string>(members.map((m: any) => m.userId));
  // Hired here, working elsewhere: listed like a member with no role.
  const linked = Array.from(hired.keys())
    .filter((userId) => !memberIds.has(userId))
    .map((userId) => ({ userId, linked: true }) as any);
  const rows = [...members, ...linked];
  const ids = Array.from(new Set(rows.map((m: any) => m.userId)));
  const hiring = await hiringCompaniesOf(
    members.map((m: any) => m.userId).filter((id: string) => !hired.has(id)),
  );
  const users = ids.length
    ? await db.user.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          name: true,
          avatar: true,
          positionTitle: true,
          status: true,
          isTestAccount: true,
          demoSeed: true,
        },
      })
    : [];
  const byId = new Map(users.map((u: any) => [u.id, u]));
  return rows
    .map((m: any) => {
      const u: any = byId.get(m.userId);
      if (!u || (u.status && u.status !== 'ACTIVE')) return null;
      if (u.isTestAccount || u.demoSeed) return null;
      const source = hired.get(m.userId);
      return {
        userId: m.userId,
        name: u.name || 'Unnamed',
        avatar: u.avatar ?? null,
        title: m.title || u.positionTitle || null,
        isOwner: (m.roleKeys ?? []).includes('owner'),
        joinedAt: String(m.joinedAt ?? m.createdAt ?? ''),
        member: !m.linked,
        hiring: source ? { companyId, source } : (hiring.get(m.userId) ?? null),
      } satisfies Person;
    })
    .filter((p): p is Person => !!p)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function avatarsFor(userIds: string[]) {
  const ids = Array.from(new Set(userIds.filter(Boolean)));
  if (!ids.length) return new Map<string, string | null>();
  const users = await db.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, avatar: true },
  });
  return new Map<string, string | null>(
    users.map((u: any) => [u.id, u.avatar ?? null]),
  );
}

/** The company's owners, the first to join first. */
export async function companyOwners(companyId: string, people?: Person[]) {
  const list = people ?? (await companyPeople(companyId));
  return list
    .filter((p) => p.isOwner)
    .sort((a, b) => a.joinedAt.localeCompare(b.joinedAt));
}

/** Who gets the Monday payments task: the one picked, else the first owner. */
export async function mondayTaskUser(companyId: string, people?: Person[]) {
  const { settings } = await collections();
  const owners = await companyOwners(companyId, people);
  const saved = await settings.findOne({ _id: companyId });
  const picked = saved?.mondayTaskUserId;
  const all = people ?? (await companyPeople(companyId));
  return (picked && all.find((p) => p.userId === picked)) || owners[0] || null;
}

/** A payment as the screens show it. */
export function paymentView(
  d: PaymentDoc,
  avatars: Map<string, string | null>,
): PaymentView {
  return {
    id: d._id.toString(),
    kind: d.kind,
    userId: d.userId,
    name: d.name,
    avatar: d.userId ? (avatars.get(d.userId) ?? null) : null,
    label: d.label,
    periodStart: d.periodStart,
    periodEnd: d.periodEnd,
    dueOn: d.dueOn,
    currency: d.currency,
    base: d.base,
    baseNote: d.baseNote,
    lines: d.lines ?? [],
    total: d.total,
    status: d.status,
    paid: d.paid
      ? {
          on: d.paid.on,
          method: d.paid.method,
          reference: d.paid.reference,
          byName: d.paid.byName,
        }
      : null,
    skipped: d.skipped
      ? { reason: d.skipped.reason, byName: d.skipped.byName }
      : null,
    slip:
      d.status === 'PAID'
        ? { number: d.slip?.number ?? slipNumber(d), title: slipTitle(d.kind) }
        : null,
    log: [...(d.log ?? [])].reverse(),
  };
}

/** "PS-2612-4F2A1" for a payslip, "RC-…" for a receipt: stable per payment. */
export const slipNumber = (d: Pick<PaymentDoc, '_id' | 'kind' | 'dueOn'>) =>
  `${slipTitle(d.kind) === 'Payslip' ? 'PS' : 'RC'}-${d.dueOn.slice(2, 4)}${d.dueOn.slice(5, 7)}-${d._id.toString().slice(-5).toUpperCase()}`;
