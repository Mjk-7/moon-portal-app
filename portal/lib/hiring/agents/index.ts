import type { Holiday } from '@/lib/policies/leave';
import type {
  HiringAgentKey,
  HiringAgentRun,
  HiringAgentSchedule,
  HiringAgentVerdict,
  JobApplication,
} from '@/models/hiring';
import { APPLICATION_STAGE } from '@/models/hiring';

/*
 * The Agents page: a hiring lead asks for a run here, and Claude on their
 * computer picks it up through the connector (lib/mcp/hiringAgents), does the
 * work and sends back what it thinks of each person. Agents only recommend;
 * the lead decides who gets an email and moves on.
 *
 * Client-safe: the rules here are shared by the page and the server.
 */

export const AGENT_KEYS: HiringAgentKey[] = [
  'SCREENING',
  'TASK_REVIEW',
  'WELLFOUND',
];

export const isAgentKey = (value: unknown): value is HiringAgentKey =>
  AGENT_KEYS.includes(value as HiringAgentKey);

/** Most people in one run, "all" included. */
export const MAX_AGENT_PEOPLE = 200;
/** Most hiring emails that may go out in one day from the Agents page. */
export const DAILY_EMAIL_LIMIT = 99;
/** A run that has said nothing for this long has stopped. */
export const STALE_RUN_MS = 90 * 60 * 1000;

export const AGENT_META: Record<
  HiringAgentKey,
  {
    name: string;
    /** What it handles, plural. */
    noun: string;
    verb: string;
    /** The stage people wait in for it; null when it brings people in. */
    stage: APPLICATION_STAGE | null;
    verdicts: Record<HiringAgentVerdict, string>;
    /** After "3 ": e.g. "good fits out of 6". */
    counted: string;
  }
> = {
  SCREENING: {
    name: 'Screening agent',
    noun: 'candidates',
    verb: 'Screen',
    stage: APPLICATION_STAGE.APPLIED,
    verdicts: {
      YES: 'Good fit',
      MAYBE: 'Maybe',
      NO: 'Not a fit',
      UNSURE: 'Couldn’t check',
    },
    counted: 'good fits out of',
  },
  TASK_REVIEW: {
    name: 'Task review agent',
    noun: 'tasks',
    verb: 'Review',
    stage: APPLICATION_STAGE.TASK_REVIEW,
    verdicts: {
      YES: 'Interview',
      MAYBE: 'Maybe',
      NO: 'Not recommended',
      UNSURE: 'No score yet',
    },
    counted: 'to interview out of',
  },
  WELLFOUND: {
    name: 'Wellfound import',
    noun: 'applicants',
    verb: 'Import',
    stage: null,
    verdicts: {
      YES: 'Good fit',
      MAYBE: 'Maybe',
      NO: 'Not a fit',
      UNSURE: 'Couldn’t check',
    },
    counted: 'good fits out of',
  },
};

export const DEFAULT_SCHEDULE: Record<HiringAgentKey, HiringAgentSchedule> = {
  SCREENING: { on: false, time: '10:00', openingIds: [], limit: 40 },
  TASK_REVIEW: { on: false, time: '16:00', openingIds: [], limit: 20 },
  WELLFOUND: { on: false, time: '10:00', openingIds: [], limit: 40 },
};

export const isLive = (run: Pick<HiringAgentRun, 'status'>) =>
  run.status === 'QUEUED' || run.status === 'RUNNING';

/* ------------------------------- working days ----------------------------- */

export interface LocalNow {
  /** YYYY-MM-DD */
  day: string;
  /** HH:mm */
  time: string;
}

export function localNow(timeZone: string, now = new Date()): LocalNow {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return {
    day: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  };
}

const addDays = (day: string, n: number) => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + n);
  return date.toISOString().slice(0, 10);
};

const isWeekend = (day: string) =>
  [0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay());

/** Optional holidays are working days: people may take them or not. */
const holidayOn = (day: string, holidays: Holiday[]) =>
  holidays.find((h) => h.date === day && !h.optional) ?? null;

/** Monday to Friday, and not one of the company's holidays. */
export const isWorkingDay = (day: string, holidays: Holiday[]) =>
  !isWeekend(day) && !holidayOn(day, holidays);

/** The next holiday on a weekday, today included. */
export const nextDayOff = (day: string, holidays: Holiday[]) =>
  [...holidays]
    .sort((a, b) => a.date.localeCompare(b.date))
    .find((h) => h.date >= day && !h.optional && !isWeekend(h.date)) ?? null;

/** Whether an automatic run should be made now. */
export const isDue = (
  schedule: HiringAgentSchedule,
  now: LocalNow,
  holidays: Holiday[],
) =>
  schedule.on &&
  schedule.lastDay !== now.day &&
  now.time >= schedule.time &&
  isWorkingDay(now.day, holidays);

/** The day of the next automatic run, or null when it is off. */
export function nextRunDay(
  schedule: HiringAgentSchedule,
  now: LocalNow,
  holidays: Holiday[],
): string | null {
  if (!schedule.on) return null;
  let day = schedule.lastDay === now.day ? addDays(now.day, 1) : now.day;
  for (let i = 0; i < 60; i += 1) {
    if (isWorkingDay(day, holidays)) return day;
    day = addDays(day, 1);
  }
  return null;
}

/* -------------------------------- settings -------------------------------- */

/** How many people from an untrusted value: a whole number, or null for all. */
export function parseLimit(value: unknown): number | null | undefined {
  if (value === null) return null;
  const n = typeof value === 'number' ? Math.floor(value) : NaN;
  return n >= 1 ? Math.min(n, MAX_AGENT_PEOPLE) : undefined;
}

/**
 * A saved schedule from an untrusted body. When it is switched on or its time
 * changes, a time already past today starts from the next working day.
 */
export function parseSchedule(
  input: unknown,
  current: HiringAgentSchedule,
  now: LocalNow,
): { schedule: HiringAgentSchedule | null; error: string | null } {
  const raw = (input ?? {}) as Record<string, unknown>;
  const time = typeof raw.time === 'string' ? raw.time : '';
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
    return { schedule: null, error: 'Choose a time.' };
  const limit = parseLimit(raw.limit);
  if (limit === undefined)
    return { schedule: null, error: 'Type a number, or choose all.' };
  const on = raw.on === true;
  const restarted = on && (!current.on || current.time !== time);
  return {
    schedule: {
      on,
      time,
      limit,
      openingIds: Array.isArray(raw.openingIds)
        ? Array.from(
            new Set(
              raw.openingIds.filter((v): v is string => typeof v === 'string'),
            ),
          ).slice(0, 200)
        : [],
      lastDay: restarted
        ? now.time >= time
          ? now.day
          : null
        : (current.lastDay ?? null),
    },
    error: null,
  };
}

/* --------------------------------- waiting -------------------------------- */

const SCREENED = /VERDICT:|\bgood fit\b|\bnot a fit\b|^\s*maybe\b/im;
const REVIEWED =
  /task review\b|task score|on hold|\b\d+(\.\d)?\s*(\/|out of)\s*10\b/i;

/**
 * Whether nobody has judged this applicant yet, going by earlier runs
 * (`judgedAt`, the last time an agent did) and by the notes on them. A task
 * sent in again after its review waits again.
 */
export function isWaiting(
  agent: HiringAgentKey,
  a: Pick<JobApplication, 'stage' | 'notes' | 'history' | 'taskSubmission'>,
  judgedAt: string | null,
): boolean {
  if (a.stage !== AGENT_META[agent].stage) return false;
  if (agent === 'SCREENING') return !judgedAt && !SCREENED.test(a.notes ?? '');
  const sentAt = a.taskSubmission?.submittedAt ?? null;
  const notedAt = (a.history ?? [])
    .filter((e) => e.type === 'NOTE' && REVIEWED.test(e.text ?? ''))
    .reduce<
      string | null
    >((last, e) => (!last || e.at > last ? e.at : last), null);
  const reviewedAt = [judgedAt, notedAt]
    .filter((at): at is string => !!at)
    .sort()
    .pop();
  if (reviewedAt) return !!sentAt && sentAt > reviewedAt;
  return !REVIEWED.test(a.notes ?? '');
}

/* ---------------------------------- views --------------------------------- */

export interface AgentRole {
  id: string;
  title: string;
  hiringLeadId: string | null;
  replyToLead: boolean;
  /** People waiting for the agent; null when that can't be known. */
  waiting: number | null;
}

export interface AgentView {
  key: HiringAgentKey;
  schedule: HiringAgentSchedule;
  nextRun: string | null;
  roles: AgentRole[];
  /** Open roles left out because they have no screening rules. */
  needRules: string[];
  /** Newest first, without their results. */
  runs: AgentRunSummary[];
  /** The run whose results show: the newest one, or the one asked for. */
  shown: HiringAgentRun | null;
}

export type AgentRunSummary = Pick<
  HiringAgentRun,
  'id' | 'status' | 'trigger' | 'queuedAt' | 'finishedAt'
>;

export interface AgentsPage {
  agents: AgentView[];
  /** Everyone in the results shown, as they are now. */
  applications: JobApplication[];
  /** Openings those people are in, the agent's roles or not. */
  openings: Omit<AgentRole, 'waiting'>[];
  checkedAt: string | null;
  sentToday: number;
  dayOff: Holiday | null;
}
