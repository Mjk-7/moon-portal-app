import type { ObjectId } from 'mongodb';

import { getMongoDb } from '@/lib/db/mongoose';
import { todayFor } from '@/lib/mcp/worklog';
import { addDays } from '@/lib/workspace/projects';

import {
  isApiKey,
  type LimitReading,
  type TokenCounts,
  type UsageDevice,
  type UsageGroup,
  type UsagePayload,
} from './types';

/*
 * Claude usage in MongoDB:
 *   ClaudeUsageAccount  one Claude account a person uses (or one API key on
 *                       one computer); { userId, tool, key } is unique. `tool`
 *                       is 'claude' today, kept so other AI tools can be
 *                       added beside it.
 *   ClaudeUsageDay      one day of one account, in the person's timezone:
 *                       tokens per computer and model, and that day's limit
 *                       readings; { accountId, day } is unique.
 * Numbers only. No prompt, reply, file or folder name is ever sent or kept.
 */

export interface AccountDoc {
  _id: ObjectId;
  userId: string;
  tool: string;
  /** The account's uuid, else `email:<email>`, else `api:<device id>`. */
  key: string;
  uuid: string | null;
  email: string | null;
  orgId: string | null;
  orgName: string | null;
  plan: string | null;
  authMethod: string | null;
  provider: string | null;
  /** Who pays: a company id, 'personal', or null when the person has not said. */
  sponsor: string | null;
  devices: UsageDevice[];
  statusline: string | null;
  /** How reading the limits went at the last sync (see AccountUsage). */
  limitsState?: string | null;
  /** When a sync last told this Claude what the person can do about it. */
  advisedAt?: string | null;
  /** The newest limit reading. */
  latest: LimitReading | null;
  firstDay: string;
  lastSyncedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface DeviceDay {
  id: string;
  models: ({ model: string } & TokenCounts)[];
  sessions: number;
  /** Half hours of the day (0-47) with any use. */
  slots: number[];
  /**
   * True when the computer told its runs apart by sign-in for this day. A
   * day without it may hold runs made with an API key or another account.
   */
  split?: boolean;
}

export interface DayDoc {
  _id: ObjectId;
  userId: string;
  accountId: string;
  day: string;
  devices: DeviceDay[];
  readings: LimitReading[];
  updatedAt: string;
}

/** Daily numbers are kept this long. */
const KEEP_DAYS = 400;
const MAX_READINGS_A_DAY = 400;

let indexed = false;

export async function usageCollections() {
  const mongo = await getMongoDb();
  const accounts = mongo.collection<AccountDoc>('ClaudeUsageAccount');
  const days = mongo.collection<DayDoc>('ClaudeUsageDay');
  if (!indexed) {
    indexed = true;
    await Promise.all([
      accounts.createIndex({ userId: 1, tool: 1, key: 1 }, { unique: true }),
      days.createIndex({ accountId: 1, day: 1 }, { unique: true }),
      days.createIndex({ userId: 1, day: 1 }),
    ]).catch((e) => {
      indexed = false;
      console.error('Claude usage indexes', e);
    });
  }
  return { accounts, days };
}

const text = (value: unknown, max = 120) =>
  typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null;

const count = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.min(Math.round(value), 1e13)
    : 0;

const percent = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(value, 1000))
    : null;

const epoch = (value: unknown) =>
  typeof value === 'number' && value > 1e9 && value < 1e11
    ? Math.round(value)
    : null;

/** The day and half hour (0-47) of a moment, in a timezone. */
export function localSlot(timezone: string | null | undefined, at: Date) {
  const zone = timezone || process.env.DEFAULT_TIMEZONE || 'Asia/Kolkata';
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(at);
  } catch {
    const iso = at.toISOString();
    return {
      day: iso.slice(0, 10),
      slot: at.getUTCHours() * 2 + (at.getUTCMinutes() >= 30 ? 1 : 0),
    };
  }
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return {
    day: `${get('year')}-${get('month')}-${get('day')}`,
    slot:
      (Number(get('hour')) % 24) * 2 + (Number(get('minute')) >= 30 ? 1 : 0),
  };
}

const HALF_HOUR = /^\d{4}-\d{2}-\d{2}T\d{2}:[03]0$/;

/** The account a sign-in's part is about, as the key it is kept under. */
function accountKey(account: UsageGroup['account'], deviceId: string) {
  const uuid = text(account?.uuid, 80);
  const email = text(account?.email, 160)?.toLowerCase() ?? null;
  if (uuid) return { key: uuid, uuid, email };
  if (email) return { key: `email:${email}`, uuid: null, email };
  return { key: `api:${deviceId}`, uuid, email };
}

export interface IngestResult {
  /** The account the sync ran under. */
  account: AccountDoc;
  days: number;
  tokens: number;
  readings: number;
  /** Runs under other sign-ins on the same computer, each kept as its own. */
  others: { account: AccountDoc; tokens: number }[];
  /** Replies whose sign-in the computer could not tell (see UsageDevice). */
  untold: number;
}

const LIMIT_STATES = ['ok', 'other', 'signin', 'nolimits', 'noclaude', 'old'];

const replies = (d?: DeviceDay) =>
  d ? d.models.reduce((sum, m) => sum + m.n, 0) : 0;

/**
 * Saves what a computer's usage script sent: the Claude account the sync ran
 * under and, beside it, runs on that computer under other sign-ins (an API
 * key, another account), each as its own account. Each computer re-sends its
 * last days whole, so a day is replaced by what it sent, unless that has
 * fewer replies than before (session files that were cleaned up in between).
 */
export async function ingestUsage(
  userId: string,
  timezone: string | null | undefined,
  payload: UsagePayload,
): Promise<IngestResult> {
  const { accounts, days } = await usageCollections();
  const now = new Date();
  const nowIso = now.toISOString();
  const today = todayFor(timezone);
  const deviceId = text(payload.device?.id, 40) ?? 'unknown';
  const device: UsageDevice = {
    id: deviceId,
    name: text(payload.device?.name, 80) ?? 'Computer',
    os: text(payload.device?.os, 30) ?? '',
    lastSyncedAt: nowIso,
  };
  const split = payload.split === 1;
  const untold =
    typeof payload.untold === 'number' ? count(payload.untold) : null;
  const state =
    typeof payload.limitsState === 'string' &&
    LIMIT_STATES.includes(payload.limitsState)
      ? payload.limitsState
      : null;

  const slotOf = new Map<string, { day: string; slot: number }>();
  const place = (halfHour: unknown) => {
    if (typeof halfHour !== 'string' || !HALF_HOUR.test(halfHour)) return null;
    let at = slotOf.get(halfHour);
    if (!at) {
      at = localSlot(timezone, new Date(`${halfHour}:00Z`));
      slotOf.set(halfHour, at);
    }
    // Nothing from the future or from before what is kept.
    return at.day > addDays(today, 1) || at.day < addDays(today, -40)
      ? null
      : at;
  };

  /** One sign-in's rows, by day of the person, for this computer. */
  const read = (group: UsageGroup) => {
    // Limit readings, newest last.
    const readings: LimitReading[] = (
      Array.isArray(group.limits) ? group.limits.slice(-3000) : []
    )
      .map((r): LimitReading | null => {
        const at = epoch(r?.[0]);
        if (!at || at > now.getTime() / 1000 + 3600) return null;
        return [at, percent(r[1]), epoch(r[2]), percent(r[3]), epoch(r[4])];
      })
      .filter((r): r is LimitReading => !!r && (r[1] != null || r[3] != null))
      .sort((a, b) => a[0] - b[0]);
    const readingsByDay = new Map<string, LimitReading[]>();
    for (const r of readings) {
      const { day } = localSlot(timezone, new Date(r[0] * 1000));
      if (day < addDays(today, -40)) continue;
      const list = readingsByDay.get(day) ?? [];
      list.push(r);
      readingsByDay.set(day, list);
    }

    const mine = new Map<string, DeviceDay>();
    const dayOf = (day: string) => {
      let d = mine.get(day);
      if (!d) {
        d = { id: deviceId, models: [], sessions: 0, slots: [] };
        if (split) d.split = true;
        mine.set(day, d);
      }
      return d;
    };
    let tokens = 0;
    for (const row of Array.isArray(group.tokens)
      ? group.tokens.slice(0, 20000)
      : []) {
      const at = place(row?.[0]);
      const model = text(row?.[1], 80);
      if (!at || !model) continue;
      const add: TokenCounts = {
        in: count(row[2]),
        out: count(row[3]),
        cw: count(row[4]),
        cw1h: count(row[5]),
        cr: count(row[6]),
        n: count(row[7]),
      };
      const d = dayOf(at.day);
      const m = d.models.find((x) => x.model === model);
      if (m) {
        m.in += add.in;
        m.out += add.out;
        m.cw += add.cw;
        m.cw1h += add.cw1h;
        m.cr += add.cr;
        m.n += add.n;
      } else d.models.push({ model, ...add });
      if (!d.slots.includes(at.slot)) d.slots.push(at.slot);
      tokens += add.in + add.out + add.cw + add.cw1h + add.cr;
    }
    for (const row of Array.isArray(group.sessions)
      ? group.sessions.slice(0, 5000)
      : []) {
      const at = place(row?.[0]);
      if (at) dayOf(at.day).sessions += count(row[1]);
    }
    return { readings, readingsByDay, mine, tokens };
  };

  // The sign-in the sync ran under first, then the others. A sign-in sent
  // twice, or one beside it with nothing used, is left out.
  const parts: {
    group: UsageGroup;
    who: ReturnType<typeof accountKey>;
    rows: ReturnType<typeof read>;
  }[] = [];
  const others = Array.isArray(payload.others)
    ? payload.others.slice(0, 4)
    : [];
  for (const group of [payload, ...others]) {
    if (!group || typeof group !== 'object') continue;
    const who = accountKey(group.account, deviceId);
    if (parts.some((p) => p.who.key === who.key)) continue;
    const rows = read(group);
    if (parts.length && !rows.mine.size && !rows.readings.length) continue;
    parts.push({ group, who, rows });
  }

  // Replies this computer has for each day, over every sign-in.
  const dayReplies = new Map<string, number>();
  for (const { rows } of parts)
    rows.mine.forEach((d, day) =>
      dayReplies.set(day, (dayReplies.get(day) ?? 0) + replies(d)),
    );

  const save = async (
    { group, who, rows }: (typeof parts)[number],
    main: boolean,
  ) => {
    const { key, uuid, email } = who;
    const { readings, readingsByDay, mine } = rows;

    // An account first seen by its email is the same one once its uuid shows.
    let account = await accounts.findOne({ userId, tool: 'claude', key });
    if (!account && uuid && email) {
      const byEmail = await accounts.findOne({
        userId,
        tool: 'claude',
        key: `email:${email}`,
      });
      if (byEmail) {
        await accounts.updateOne({ _id: byEmail._id }, { $set: { key, uuid } });
        account = { ...byEmail, key, uuid };
      }
    }
    // A computer whose sign-in the script could not tell (a session the
    // Claude desktop app signed in, before the script read that) was kept
    // under `api:<device id>` with no API key named. It is this account now
    // that it shows. A real API key's record stays its own.
    if (!account && uuid && main) {
      const untold = await accounts.findOne({
        userId,
        tool: 'claude',
        key: `api:${deviceId}`,
      });
      if (untold && !isApiKey(untold.authMethod)) {
        await accounts.updateOne({ _id: untold._id }, { $set: { key, uuid } });
        account = { ...untold, key, uuid };
      }
    }

    const newest = readings.at(-1) ?? null;
    const latest =
      newest && (!account?.latest || newest[0] >= account.latest[0])
        ? newest
        : (account?.latest ?? null);
    const authMethod = text(group.account?.authMethod, 40);
    // The reading on this computer was for one account: for another one
    // beside it, the same word means "not this one".
    const limitsState = readings.length
      ? 'ok'
      : !uuid && isApiKey(authMethod)
        ? null
        : !main && state === 'ok'
          ? 'other'
          : state;

    const details = {
      uuid: uuid ?? account?.uuid ?? null,
      email: email ?? account?.email ?? null,
      orgId: text(group.account?.orgId, 80) ?? account?.orgId ?? null,
      orgName: text(group.account?.orgName, 120) ?? account?.orgName ?? null,
      plan: text(group.account?.plan, 40) ?? account?.plan ?? null,
      authMethod,
      provider: text(group.account?.provider, 40),
      statusline: text(payload.statusline, 20),
      limitsState,
      latest,
      lastSyncedAt: nowIso,
      updatedAt: nowIso,
    };
    // Replies with no sign-in noted are this account's, as far as anyone
    // can tell: only the account the sync ran under carries the count.
    const here: UsageDevice =
      main && untold != null ? { ...device, untold } : device;
    if (account) {
      const devices = [
        here,
        ...(account.devices ?? []).filter((d) => d.id !== deviceId),
      ].slice(0, 12);
      await accounts.updateOne(
        { _id: account._id },
        { $set: { ...details, devices } },
      );
      account = { ...account, ...details, devices };
    } else {
      const fresh = {
        userId,
        tool: 'claude',
        key,
        ...details,
        sponsor: null,
        devices: [here],
        firstDay: today,
        createdAt: nowIso,
      };
      const made = await accounts.insertOne(fresh as AccountDoc);
      account = { ...fresh, _id: made.insertedId } as AccountDoc;
    }
    const accountId = String(account._id);

    const touched = Array.from(
      new Set([...mine.keys(), ...readingsByDay.keys()]),
    );
    const earliest = [...touched].sort()[0];
    if (earliest && earliest < account.firstDay) {
      await accounts.updateOne(
        { _id: account._id },
        { $set: { firstDay: earliest } },
      );
      account = { ...account, firstDay: earliest };
    }
    // Told apart: also the days this computer has under other sign-ins only,
    // which may have been kept under this account before.
    const moved = split
      ? Array.from(dayReplies.keys()).filter((day) => !touched.includes(day))
      : [];
    const existing =
      touched.length || moved.length
        ? await days
            .find({ accountId, day: { $in: [...touched, ...moved] } })
            .toArray()
        : [];

    await Promise.all(
      [...touched, ...moved].map((day) => {
        const doc = existing.find((e) => e.day === day);
        const was = doc?.devices?.find((d) => d.id === deviceId);
        const sent = mine.get(day);
        // What this computer had under this account was every sign-in's
        // runs together. The day is still whole on the computer (no fewer
        // replies over all sign-ins), so its part of it now is the right one.
        const toldApart =
          split &&
          !!was &&
          !was.split &&
          (dayReplies.get(day) ?? 0) >= replies(was);
        if (!touched.includes(day) && !toldApart) return null;
        let devices = [...(doc?.devices ?? [])];
        if (sent && (toldApart || replies(sent) >= replies(was))) {
          sent.slots.sort((a, b) => a - b);
          const i = devices.findIndex((d) => d.id === deviceId);
          if (i >= 0) devices[i] = sent;
          else devices.push(sent);
        } else if (!sent && toldApart) {
          devices = devices.filter((d) => d.id !== deviceId);
        }
        const seen = new Map<number, LimitReading>();
        for (const r of [
          ...(doc?.readings ?? []),
          ...(readingsByDay.get(day) ?? []),
        ])
          seen.set(r[0], r);
        const merged = Array.from(seen.values())
          .sort((a, b) => a[0] - b[0])
          .slice(-MAX_READINGS_A_DAY);
        // Nothing of this account's is left on that day.
        if (!devices.length && !merged.length)
          return days.deleteOne({ accountId, day });
        return days.updateOne(
          { accountId, day },
          {
            $set: { userId, devices, readings: merged, updatedAt: nowIso },
          },
          { upsert: true },
        );
      }),
    );

    // Days older than what the Portal keeps go, a little at each sync.
    await days
      .deleteMany({ accountId, day: { $lt: addDays(today, -KEEP_DAYS) } })
      .catch(() => undefined);

    return account;
  };

  // One after the other: the first may take over a record the next would
  // otherwise find.
  const saved: AccountDoc[] = [];
  for (let i = 0; i < parts.length; i++)
    saved.push(await save(parts[i], i === 0));

  return {
    account: saved[0],
    days: parts[0].rows.mine.size,
    tokens: parts[0].rows.tokens,
    readings: parts[0].rows.readings.length,
    others: saved.slice(1).map((account, i) => ({
      account,
      tokens: parts[i + 1].rows.tokens,
    })),
    untold: untold ?? 0,
  };
}
