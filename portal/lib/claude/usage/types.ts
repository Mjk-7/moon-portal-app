/*
 * Claude usage in the Portal: what a person's computer sends (the usage
 * script, public/claude/usage.sh) and what the person's page and the team
 * table show. Shared by the server and the screens.
 */

/** Tokens of one kind of use. `cw`: 5-minute cache writes, `cw1h`: 1-hour. */
export interface TokenCounts {
  in: number;
  out: number;
  cw: number;
  cw1h: number;
  cr: number;
  /** Replies from Claude. */
  n: number;
}

export const NO_TOKENS: TokenCounts = {
  in: 0,
  out: 0,
  cw: 0,
  cw1h: 0,
  cr: 0,
  n: 0,
};

export const addTokens = (a: TokenCounts, b: TokenCounts): TokenCounts => ({
  in: a.in + b.in,
  out: a.out + b.out,
  cw: a.cw + b.cw,
  cw1h: a.cw1h + b.cw1h,
  cr: a.cr + b.cr,
  n: a.n + b.n,
});

/** Every token Claude read or wrote. */
export const totalTokens = (t: TokenCounts) =>
  t.in + t.out + t.cw + t.cw1h + t.cr;

/**
 * One reading of the limits, as Claude Code gives them (to a status line, or
 * with its own /usage): when (epoch seconds), the 5-hour session's percentage
 * and its reset, the 7-day week's percentage and its reset.
 */
export type LimitReading = [
  at: number,
  five: number | null,
  fiveReset: number | null,
  week: number | null,
  weekReset: number | null,
];

/** Who pays for a Claude account: a company, the person, or not said yet. */
export const PERSONAL_SPONSOR = 'personal';

/**
 * Whether a sign-in (Claude Code's `authMethod`) is an API key. "none", or
 * nothing, is a computer whose sign-in could not be told: not an API key.
 */
export const isApiKey = (authMethod: string | null | undefined) =>
  !!authMethod && authMethod.toLowerCase().includes('api');

export interface UsageDevice {
  id: string;
  name: string;
  os: string;
  lastSyncedAt: string;
  /**
   * Replies in its last sync (about 8 days) from a Claude Code too old to
   * note which sign-in it used. They are counted under this account, so runs
   * with an API key may be among them. Absent from a script that did not say.
   */
  untold?: number;
}

/** The weekly limit as a bar, cut into what each day added. */
export interface WeekBar {
  /** When this week of the limit resets, epoch seconds. */
  reset: number;
  /** Percent used at the last reading. */
  used: number;
  /** Already used at the first reading the Portal has: no day to give it to. */
  before: number;
  segments: { day: string; added: number }[];
  lastAt: number;
}

export interface UsageDay {
  day: string;
  tokens: TokenCounts;
  /** USD at API prices. */
  worth: number;
  sessions: number;
  activeHours: number;
  /** Percent of the weekly limit this day added; null with no readings. */
  weekAdded: number | null;
  /** The weekly percentage at the day's last reading. */
  weekEnd: number | null;
  /** The highest the 5-hour session got that day. */
  sessionPeak: number | null;
  /** Sessions that hit their limit that day. */
  sessionHits: number;
}

export interface ModelShare {
  /** "Fable 5.2" */
  label: string;
  family: ModelFamily;
  tokens: number;
  replies: number;
  worth: number;
}

export type ModelFamily = 'fable' | 'opus' | 'sonnet' | 'haiku' | 'other';

export type UsageFlag = 'not_synced' | 'stale' | 'at_limit' | 'under_used';

export interface AccountUsage {
  id: string;
  /** What to call it: the email, or "API key on <computer>". */
  label: string;
  email: string | null;
  orgName: string | null;
  /** "Max", "Team", ... as Claude Code names the plan. */
  plan: string | null;
  authMethod: string | null;
  /** A company id, "personal", or null when the person has not said. */
  sponsor: string | null;
  /** True when the viewer may not see this account's numbers. */
  hidden: boolean;
  lastSyncedAt: string | null;
  devices: UsageDevice[];
  /** Whether the status line that saves the limits is on: on, off, other, declined. */
  statusline: string | null;
  /**
   * How reading the limits went at the last sync: ok, other (read, but for
   * another account), signin (Claude Code has no sign-in of its own there),
   * nolimits, noclaude, old. Null from a script that did not say.
   */
  limitsState: string | null;
  /** The limits now, from the last reading; null when never read. */
  now: {
    at: number;
    session: { used: number; reset: number | null; over: boolean } | null;
    week: { used: number; reset: number | null; over: boolean } | null;
  } | null;
  days: UsageDay[];
  totals: {
    tokens: TokenCounts;
    worth: number;
    sessions: number;
    activeHours: number;
    activeDays: number;
    sessionHits: number;
  };
  models: ModelShare[];
  /** The week of the limit that this calendar week ends in. */
  weekBar: WeekBar | null;
  /** The one before, when it ended during this calendar week. */
  previousBar: WeekBar | null;
  flags: UsageFlag[];
}

export interface PersonUsage {
  allowed: true;
  isSelf: boolean;
  /** Monday and Sunday of the week shown, in the person's timezone. */
  from: string;
  to: string;
  today: string;
  /** The first day the Portal has anything for, to stop stepping back. */
  firstDay: string | null;
  accounts: AccountUsage[];
  /** Own page only: companies the person can say pay for an account. */
  companies: { id: string; name: string }[];
}

export interface TeamUsageRow {
  user: {
    id: string;
    name: string | null;
    avatar: string | null;
    positionTitle?: string | null;
  };
  accounts: AccountUsage[];
  flags: UsageFlag[];
}

export interface TeamUsage {
  from: string;
  to: string;
  today: string;
  rows: TeamUsageRow[];
}

/** One sign-in's part of an upload: the account and what was used under it. */
export interface UsageGroup {
  account: {
    uuid: string;
    email: string;
    orgId: string;
    orgName: string;
    plan: string;
    authMethod: string;
    provider: string;
  };
  limits?: LimitReading[];
  /** [half hour (UTC, "2026-12-28T10:30"), model, in, out, cw, cw1h, cr, n] */
  tokens?: [string, string, number, number, number, number, number, number][];
  /** [half hour, sessions started] */
  sessions?: [string, number][];
}

/** What the usage script posts: the sign-in the sync ran under, and the rest. */
export interface UsagePayload extends UsageGroup {
  v: number;
  status: 'ok' | 'fresh' | 'nothing';
  tool: string;
  device: { id: string; name: string; os: string };
  now: number;
  statusline: string;
  since?: string;
  lastSynced?: number;
  /**
   * 1 when the session files said which sign-in each run used, so runs with
   * an API key or under another account are not in this account's numbers.
   */
  split?: number;
  /** Replies whose session files do not say the sign-in (counted here). */
  untold?: number;
  /** How reading the limits went on this computer (see AccountUsage). */
  limitsState?: string;
  /** Runs on this computer under other sign-ins, each its own account. */
  others?: UsageGroup[];
}
