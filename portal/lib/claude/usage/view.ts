import { ObjectId } from 'mongodb';

import { todayFor } from '@/lib/mcp/worklog';
import { db } from '@/lib/mongodb/db-client';
import { listablePeopleIds } from '@/lib/people/visibility';
import { hasPermission } from '@/lib/permissions/matching';
import type { SessionUser } from '@/lib/permissions/server';
import { addDays } from '@/lib/workspace/projects';
import { getWorkspaceForUser } from '@/lib/workspace/server';
import type { CompanyMember } from '@/models/workspace';
import { MEMBER_STATUS } from '@/models/workspace';

import { AT_LIMIT, type DatedReading, limitsNow, readLimits } from './limits';
import { modelFamily, modelLabel, worthOf } from './pricing';
import { type AccountDoc, type DayDoc, usageCollections } from './store';
import {
  type AccountUsage,
  addTokens,
  isApiKey,
  type ModelShare,
  NO_TOKENS,
  PERSONAL_SPONSOR,
  type PersonUsage,
  type TeamUsage,
  type TeamUsageRow,
  type TokenCounts,
  totalTokens,
  type UsageDay,
  type UsageFlag,
  type WeekBar,
} from './types';

/*
 * What the person's page and the team table show of Claude usage, and who
 * may see it: the person themself always; others only with the "Claude
 * usage" permission (usage:read) in the company that pays for the account,
 * or, while the person has not said who pays, in a company they are both in.
 */

export const USAGE_PERMISSION = 'usage:read';
/** A seat that ends its week under this is "under-used". */
const UNDER_USED = 20;
/** Session limits hit in a week before it counts as at the limit. */
const SESSION_HITS_FLAG = 3;
/** No sync for this long is "stale". */
const STALE_DAYS = 3;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Monday to Sunday of the week `day` is in. */
export function weekOf(day: string) {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  const from = addDays(day, -((weekday + 6) % 7));
  return { from, to: addDays(from, 6) };
}

/** The week a request asks for (any day of it), never after this week. */
export function readWeek(asked: string | null, today: string) {
  const day = asked && DAY.test(asked) && asked <= today ? asked : today;
  return weekOf(day);
}

type Sight = 'full' | 'hidden' | 'none';

const planLabel = (plan: string | null) =>
  plan
    ? plan
        .replace(/[_-]+/g, ' ')
        .replace(/^claude /i, '')
        .replace(/\b\w/g, (c) => c.toUpperCase())
    : null;

const labelOf = (a: AccountDoc) =>
  a.email ??
  (isApiKey(a.authMethod)
    ? `API key on ${a.devices?.[0]?.name ?? 'a computer'}`
    : 'Claude account');

const round2 = (n: number) => Math.round(n * 100) / 100;

/** One account's week, from its day records (which start 8 days earlier). */
function summarise(
  account: AccountDoc,
  docs: DayDoc[],
  from: string,
  to: string,
  today: string,
  nowSeconds: number,
  sight: Sight,
): AccountUsage {
  const base = {
    id: String(account._id),
    label: labelOf(account),
    email: account.email,
    orgName: account.orgName,
    plan: planLabel(account.plan),
    authMethod: account.authMethod,
    sponsor: account.sponsor ?? null,
    lastSyncedAt: account.lastSyncedAt ?? null,
  };
  if (sight !== 'full')
    return {
      ...base,
      hidden: true,
      devices: [],
      statusline: null,
      limitsState: null,
      now: null,
      days: [],
      totals: {
        tokens: NO_TOKENS,
        worth: 0,
        sessions: 0,
        activeHours: 0,
        activeDays: 0,
        sessionHits: 0,
      },
      models: [],
      weekBar: null,
      previousBar: null,
      flags: [],
    };

  const byDay = new Map(docs.map((d) => [d.day, d]));
  const readings: DatedReading[] = docs.flatMap((d) =>
    (d.readings ?? []).map((reading) => ({ day: d.day, reading })),
  );
  const limits = readLimits(readings);

  const models = new Map<string, ModelShare>();
  const days: UsageDay[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const doc = byDay.get(day);
    let tokens: TokenCounts = NO_TOKENS;
    let worth = 0;
    let sessions = 0;
    const slots = new Set<number>();
    for (const device of doc?.devices ?? []) {
      sessions += device.sessions ?? 0;
      (device.slots ?? []).forEach((s) => slots.add(s));
      for (const { model, ...counts } of device.models ?? []) {
        const cost = worthOf(model, counts);
        tokens = addTokens(tokens, counts);
        worth += cost;
        const label = modelLabel(model);
        const share = models.get(label) ?? {
          label,
          family: modelFamily(model),
          tokens: 0,
          replies: 0,
          worth: 0,
        };
        share.tokens += totalTokens(counts);
        share.replies += counts.n;
        share.worth += cost;
        models.set(label, share);
      }
    }
    const limit = limits.days.get(day);
    days.push({
      day,
      tokens,
      worth: round2(worth),
      sessions,
      activeHours: slots.size / 2,
      weekAdded: limit ? limit.weekAdded : null,
      weekEnd: limit?.weekEnd ?? null,
      sessionPeak: limit?.sessionPeak ?? null,
      sessionHits: limit?.sessionHits ?? 0,
    });
  }

  // The weeks of the limit with a reading inside this calendar week.
  const inWeek = limits.weeks.filter((w: WeekBar) =>
    w.segments.some((s) => s.day >= from && s.day <= to),
  );
  const weekBar = inWeek.at(-1) ?? null;
  const previousBar = inWeek.length > 1 ? inWeek[inWeek.length - 2] : null;

  const flags: UsageFlag[] = [];
  const last = account.lastSyncedAt
    ? new Date(account.lastSyncedAt).getTime() / 1000
    : 0;
  if (nowSeconds - last > STALE_DAYS * 86400) flags.push('stale');
  const bars = [previousBar, weekBar].filter((b): b is WeekBar => !!b);
  // At the limit: a weekly limit used up, or the 5-hour session limit hit
  // often enough in the week to keep stopping the work.
  const sessionHits = days.reduce((n, d) => n + d.sessionHits, 0);
  if (bars.some((b) => b.used >= AT_LIMIT) || sessionHits >= SESSION_HITS_FLAG)
    flags.push('at_limit');
  // Under-used: a week of the limit that ended (or ends within a day) low.
  if (
    bars.some((b) => b.used < UNDER_USED && b.reset - nowSeconds < 86400) &&
    !flags.includes('at_limit')
  )
    flags.push('under_used');

  const totals = days.reduce(
    (t, d) => ({
      tokens: addTokens(t.tokens, d.tokens),
      worth: t.worth + d.worth,
      sessions: t.sessions + d.sessions,
      activeHours: t.activeHours + d.activeHours,
      activeDays: t.activeDays + (d.tokens.n > 0 ? 1 : 0),
      sessionHits: t.sessionHits + d.sessionHits,
    }),
    {
      tokens: NO_TOKENS,
      worth: 0,
      sessions: 0,
      activeHours: 0,
      activeDays: 0,
      sessionHits: 0,
    },
  );

  return {
    ...base,
    hidden: false,
    devices: account.devices ?? [],
    statusline: account.statusline ?? null,
    limitsState: account.limitsState ?? null,
    // "Now" only means something on the week that holds today.
    now:
      today >= from && today <= to
        ? limitsNow(account.latest, nowSeconds)
        : null,
    days,
    totals: { ...totals, worth: round2(totals.worth) },
    models: Array.from(models.values())
      .map((m) => ({ ...m, worth: round2(m.worth) }))
      .sort((a, b) => b.tokens - a.tokens),
    weekBar,
    previousBar,
    flags,
  };
}

/** Day records of some accounts for a week, with the 8 days before it. */
async function loadDays(accountIds: string[], from: string, to: string) {
  if (!accountIds.length) return new Map<string, DayDoc[]>();
  const { days } = await usageCollections();
  const docs = await days
    .find({
      accountId: { $in: accountIds },
      day: { $gte: addDays(from, -8), $lte: to },
    })
    .sort({ day: 1 })
    .toArray();
  const byAccount = new Map<string, DayDoc[]>();
  for (const doc of docs) {
    const list = byAccount.get(doc.accountId) ?? [];
    list.push(doc);
    byAccount.set(doc.accountId, list);
  }
  return byAccount;
}

/** Companies (not PERSONAL) where the viewer holds the usage permission. */
async function usageCompanies(viewer: SessionUser) {
  const workspace = await getWorkspaceForUser(viewer, { orderByPoints: false });
  return workspace.filter(
    (w) =>
      !w.company.isPersonal && hasPermission(w.permissions, USAGE_PERMISSION),
  );
}

const activeCompanyIds = async (userId: string) => {
  const memberships: CompanyMember[] = await db.companyMember.findMany({
    where: { userId, status: MEMBER_STATUS.ACTIVE },
    select: { companyId: true },
  });
  return memberships.map((m) => m.companyId);
};

/**
 * A person's Claude usage for one week, as `viewer` may see it; null when
 * they may not see any of it.
 */
export async function loadPersonUsage(
  viewer: SessionUser,
  personId: string,
  askedWeek: string | null,
): Promise<PersonUsage | null> {
  const isSelf = viewer.id === personId;
  const person = await db.user.findFirst({
    where: { id: personId },
    select: { id: true, timezone: true },
  });
  if (!person) return null;

  // Companies both are in, where the viewer may read usage.
  let readable = new Set<string>();
  if (!isSelf) {
    const theirs = new Set(await activeCompanyIds(personId));
    readable = new Set(
      (await usageCompanies(viewer))
        .map((w) => w.company.id)
        .filter((id) => theirs.has(id)),
    );
    if (!readable.size) return null;
  }

  const sight = (a: AccountDoc): Sight => {
    if (isSelf) return 'full';
    if (a.sponsor === PERSONAL_SPONSOR) return 'hidden';
    if (a.sponsor) return readable.has(a.sponsor) ? 'full' : 'none';
    return 'full';
  };

  const today = todayFor(person.timezone);
  const { from, to } = readWeek(askedWeek, today);
  const { accounts } = await usageCollections();
  const found = (
    await accounts
      .find({ userId: personId })
      .sort({ lastSyncedAt: -1 })
      .toArray()
  ).filter((a) => sight(a) !== 'none');
  const days = await loadDays(
    found.filter((a) => sight(a) === 'full').map((a) => String(a._id)),
    from,
    to,
  );
  const nowSeconds = Date.now() / 1000;

  let companies: { id: string; name: string }[] = [];
  if (isSelf) {
    const workspace = await getWorkspaceForUser(viewer, {
      orderByPoints: false,
    });
    companies = workspace
      .filter((w) => !w.company.isPersonal)
      .map((w) => ({ id: w.company.id, name: w.company.name }));
  }

  return {
    allowed: true,
    isSelf,
    from,
    to,
    today,
    firstDay: found.map((a) => a.firstDay).sort()[0] ?? null,
    accounts: found.map((a) =>
      summarise(
        a,
        days.get(String(a._id)) ?? [],
        from,
        to,
        today,
        nowSeconds,
        sight(a),
      ),
    ),
    companies,
  };
}

/**
 * Everyone in a company with their Claude accounts for one week: the ones
 * the company pays for, and the ones whose payer has not been said.
 */
export async function loadTeamUsage(
  viewer: SessionUser,
  companyId: string,
  askedWeek: string | null,
): Promise<TeamUsage> {
  const today = todayFor(null);
  const { from, to } = readWeek(askedWeek, today);
  const members: CompanyMember[] = await db.companyMember.findMany({
    where: { companyId, status: MEMBER_STATUS.ACTIVE },
    select: { userId: true },
  });
  const ids = await listablePeopleIds(
    viewer.id,
    members.map((m) => m.userId),
  );
  const users: {
    id: string;
    name: string | null;
    avatar: string | null;
    positionTitle?: string | null;
    timezone?: string | null;
  }[] = ids.length
    ? await db.user.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          name: true,
          avatar: true,
          positionTitle: true,
          timezone: true,
        },
      })
    : [];

  const { accounts } = await usageCollections();
  const sight = (a: AccountDoc): Sight =>
    a.sponsor === PERSONAL_SPONSOR
      ? 'hidden'
      : !a.sponsor || a.sponsor === companyId
        ? 'full'
        : 'none';
  const found = (
    ids.length
      ? await accounts
          .find({ userId: { $in: ids } })
          .sort({ lastSyncedAt: -1 })
          .toArray()
      : []
  ).filter((a) => sight(a) !== 'none');
  const days = await loadDays(
    found.filter((a) => sight(a) === 'full').map((a) => String(a._id)),
    from,
    to,
  );
  const nowSeconds = Date.now() / 1000;

  const rows: TeamUsageRow[] = users.map((user) => {
    const mine = found
      .filter((a) => a.userId === user.id)
      .map((a) =>
        summarise(
          a,
          days.get(String(a._id)) ?? [],
          from,
          to,
          todayFor(user.timezone),
          nowSeconds,
          sight(a),
        ),
      );
    const open = mine.filter((a) => !a.hidden);
    const flags: UsageFlag[] = !open.length
      ? ['not_synced']
      : Array.from(new Set(open.flatMap((a) => a.flags)));
    return {
      user: {
        id: user.id,
        name: user.name,
        avatar: user.avatar,
        positionTitle: user.positionTitle ?? null,
      },
      accounts: mine,
      flags,
    };
  });
  // Most used first; people with nothing at the end, by name.
  const used = (r: TeamUsageRow) =>
    r.accounts.reduce((sum, a) => sum + totalTokens(a.totals.tokens), 0);
  rows.sort(
    (a, b) =>
      used(b) - used(a) || (a.user.name ?? '').localeCompare(b.user.name ?? ''),
  );
  return { from, to, today, rows };
}

/**
 * The person says who pays for one of their Claude accounts: one of their
 * companies, themself ('personal'), or nobody yet (null).
 */
export async function setSponsor(
  user: SessionUser,
  accountId: string,
  sponsor: string | null,
) {
  if (!ObjectId.isValid(accountId)) return false;
  if (sponsor && sponsor !== PERSONAL_SPONSOR) {
    const mine = await activeCompanyIds(user.id);
    if (!mine.includes(sponsor)) return false;
  }
  const { accounts } = await usageCollections();
  const result = await accounts.updateOne(
    { _id: new ObjectId(accountId), userId: user.id },
    { $set: { sponsor: sponsor || null, updatedAt: new Date().toISOString() } },
  );
  return result.matchedCount > 0;
}
