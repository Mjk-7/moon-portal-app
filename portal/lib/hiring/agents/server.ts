import { db } from '@/lib/mongodb/db-client';
import type { Holiday } from '@/lib/policies/leave';
import { loadPolicies } from '@/lib/policies/store';
import { nowIso } from '@/lib/workspace/server';
import type {
  HiringAgentKey,
  HiringAgentLeftOut,
  HiringAgentResult,
  HiringAgentRun,
  HiringAgentRunStatus,
  HiringAgentSchedule,
  HiringAgentSetup,
  HiringAgentVerdict,
  JobApplication,
  JobOpening,
} from '@/models/hiring';
import { HIRING_EMAIL_STATUS, JOB_OPENING_STATUS } from '@/models/hiring';

import {
  AGENT_KEYS,
  AGENT_META,
  type AgentRole,
  type AgentsPage,
  type AgentView,
  DEFAULT_SCHEDULE,
  isDue,
  isLive,
  isWaiting,
  localNow,
  MAX_AGENT_PEOPLE,
  nextDayOff,
  nextRunDay,
  parseLimit,
  parseSchedule,
  STALE_RUN_MS,
} from './index';

const TIMEZONE = process.env.DEFAULT_TIMEZONE || 'Asia/Kolkata';
const PAST_RUNS = 6;
const LIVE: HiringAgentRunStatus[] = ['QUEUED', 'RUNNING'];

export class AgentError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Whose agents: each hiring lead has their own in each company. */
export interface AgentOwner {
  companyId: string;
  ownerId: string;
}

/**
 * Whether they lead a role in the company, archived ones aside. The Agents
 * page is for hiring leads only.
 */
export const leadsRole = async (owner: AgentOwner): Promise<boolean> =>
  !!(await db.jobOpening.findFirst({
    where: {
      companyId: owner.companyId,
      hiringLeadId: owner.ownerId,
      status: { notIn: [JOB_OPENING_STATUS.ARCHIVED] },
    },
  }));

const holidaysOf = async (companyId: string): Promise<Holiday[]> =>
  (await loadPolicies(companyId)).leave.content.holidays ?? [];

/** Hiring emails the company sent today, whoever sent them. */
export async function emailsSentToday(companyId: string): Promise<number> {
  const { day } = localNow(TIMEZONE);
  // Nowhere is more than 14 hours from UTC, so this covers all of today.
  const from = new Date(Date.parse(`${day}T00:00:00Z`) - 14 * 3600000);
  const emails: Array<{ sentAt: string }> = await db.hiringEmail.findMany({
    where: {
      companyId,
      sentAt: { gte: from.toISOString() },
      status: { notIn: [HIRING_EMAIL_STATUS.FAILED] },
    },
    select: { sentAt: true },
  });
  return emails.filter(
    (e) => localNow(TIMEZONE, new Date(e.sentAt)).day === day,
  ).length;
}

/* ---------------------------------- setup --------------------------------- */

const setupOf = (owner: AgentOwner): Promise<HiringAgentSetup | null> =>
  db.hiringAgentSetup.findFirst({ where: { ...owner } });

const scheduleOf = (
  setup: HiringAgentSetup | null,
  agent: HiringAgentKey,
): HiringAgentSchedule => ({
  ...DEFAULT_SCHEDULE[agent],
  ...setup?.schedules?.[agent],
});

/** Saves part of the setup, one path at a time so two saves can't clash. */
async function saveSetup(owner: AgentOwner, data: Record<string, unknown>) {
  const at = nowIso();
  await db.hiringAgentSetup.upsert({
    where: { ...owner },
    create: { ...owner, createdAt: at },
    update: { ...data, updatedAt: at },
  });
}

export async function saveSchedule(
  owner: AgentOwner,
  agent: HiringAgentKey,
  input: unknown,
) {
  const current = scheduleOf(await setupOf(owner), agent);
  const { schedule, error } = parseSchedule(input, current, localNow(TIMEZONE));
  if (error || !schedule) throw new AgentError(400, error ?? 'Not saved.');
  await saveSetup(owner, { [`schedules.${agent}`]: { set: schedule } });
}

/* --------------------------------- waiting -------------------------------- */

interface Waiting {
  roles: JobOpening[];
  needRules: string[];
  /** Oldest first. */
  people: JobApplication[];
}

/** The lead's roles an agent works on, and who waits for it there. */
async function waitingFor(
  owner: AgentOwner,
  agents: HiringAgentKey[],
): Promise<Record<HiringAgentKey, Waiting>> {
  const openings: JobOpening[] = await db.jobOpening.findMany({
    where: {
      companyId: owner.companyId,
      hiringLeadId: owner.ownerId,
      status: { in: [JOB_OPENING_STATUS.OPEN, JOB_OPENING_STATUS.CLOSED] },
    },
    orderBy: { title: 'asc' },
  });
  const stages = agents.map((k) => AGENT_META[k].stage).filter(Boolean);
  const applications: JobApplication[] =
    openings.length && stages.length
      ? await db.jobApplication.findMany({
          where: {
            openingId: { in: openings.map((o) => o.id) },
            stage: { in: stages },
          },
        })
      : [];
  const past: Array<Pick<HiringAgentRun, 'agent' | 'results'>> =
    applications.length
      ? await db.hiringAgentRun.findMany({
          where: { companyId: owner.companyId },
          select: { agent: true, results: true },
        })
      : [];
  const judged = new Map<string, string>();
  for (const run of past)
    for (const r of run.results ?? []) {
      // An import screens people too.
      const agent = run.agent === 'WELLFOUND' ? 'SCREENING' : run.agent;
      const key = `${agent}:${r.applicationId}`;
      if ((judged.get(key) ?? '') < r.at) judged.set(key, r.at);
    }

  const out = {} as Record<HiringAgentKey, Waiting>;
  for (const agent of agents) {
    const people = applications
      .filter((a) =>
        isWaiting(agent, a, judged.get(`${agent}:${a.id}`) ?? null),
      )
      .sort((a, b) => since(agent, a).localeCompare(since(agent, b)));
    const open = openings.filter((o) => o.status === JOB_OPENING_STATUS.OPEN);
    // People who did a task are owed an answer after the role closes too.
    const roles =
      agent === 'TASK_REVIEW'
        ? openings.filter(
            (o) =>
              o.status === JOB_OPENING_STATUS.OPEN ||
              people.some((a) => a.openingId === o.id),
          )
        : open.filter((o) => o.screening?.trim());
    out[agent] = {
      roles,
      needRules:
        agent === 'TASK_REVIEW'
          ? []
          : open.filter((o) => !o.screening?.trim()).map((o) => o.title),
      people: people.filter((a) => roles.some((o) => o.id === a.openingId)),
    };
  }
  return out;
}

const since = (agent: HiringAgentKey, a: JobApplication) =>
  String(
    (agent === 'TASK_REVIEW' && a.taskSubmission?.submittedAt) || a.submittedAt,
  );

/* ----------------------------------- runs --------------------------------- */

async function createRun(
  owner: AgentOwner,
  agent: HiringAgentKey,
  trigger: 'MANUAL' | 'AUTO',
  waiting: Waiting,
  openingIds: string[],
  limit: number | null,
): Promise<HiringAgentRun> {
  const roles = waiting.roles.filter(
    (o) => !openingIds.length || openingIds.includes(o.id),
  );
  const imports = !AGENT_META[agent].stage;
  const people = imports
    ? []
    : waiting.people
        .filter((a) => roles.some((o) => o.id === a.openingId))
        .slice(0, limit ?? MAX_AGENT_PEOPLE);
  const nobody = !roles.length || (!imports && !people.length);
  if (nobody && trigger === 'MANUAL')
    throw new AgentError(
      400,
      roles.length ? 'Nobody is waiting in those roles.' : 'Choose a role.',
    );
  const at = nowIso();
  return db.hiringAgentRun.create({
    data: {
      ...owner,
      agent,
      trigger,
      status: nobody ? 'DONE' : 'QUEUED',
      openingIds: roles.map((o) => o.id),
      limit,
      applicationIds: people.map((a) => a.id),
      step: null,
      results: [],
      leftOut: [],
      summary: nobody ? 'Nobody was waiting.' : null,
      queuedAt: at,
      startedAt: null,
      finishedAt: nobody ? at : null,
      createdAt: at,
      updatedAt: at,
    },
  });
}

/** Queues a run asked for on the page. */
export async function requestRun(
  owner: AgentOwner,
  agent: HiringAgentKey,
  input: { openingIds?: unknown; limit?: unknown },
) {
  const limit = parseLimit(input.limit);
  if (limit === undefined)
    throw new AgentError(400, 'Type a number, or choose all.');
  await closeStaleRuns(owner);
  if (
    await db.hiringAgentRun.count({
      where: { ...owner, agent, status: { in: LIVE } },
    })
  )
    throw new AgentError(409, `${AGENT_META[agent].name} is already running.`);
  const waiting = (await waitingFor(owner, [agent]))[agent];
  const openingIds = Array.isArray(input.openingIds)
    ? input.openingIds.filter((v): v is string => typeof v === 'string')
    : [];
  return createRun(owner, agent, 'MANUAL', waiting, openingIds, limit);
}

/** Stops a run. The computer hears it the next time it reports. */
export async function cancelRun(run: HiringAgentRun) {
  const at = nowIso();
  await db.hiringAgentRun.updateMany({
    where: { id: run.id, status: { in: LIVE } },
    data: { status: 'CANCELLED', step: null, finishedAt: at, updatedAt: at },
  });
}

/** Ends runs whose computer went quiet, so they don't block the next one. */
async function closeStaleRuns(owner: AgentOwner) {
  const at = nowIso();
  await db.hiringAgentRun.updateMany({
    where: {
      ...owner,
      status: 'RUNNING',
      updatedAt: { lt: new Date(Date.now() - STALE_RUN_MS).toISOString() },
    },
    data: {
      status: 'FAILED',
      step: null,
      summary: 'Your computer stopped before it finished. Run it again.',
      finishedAt: at,
      updatedAt: at,
    },
  });
}

/** Makes the automatic runs that are due today. */
async function queueDueRuns(owner: AgentOwner) {
  const setup = await setupOf(owner);
  const now = localNow(TIMEZONE);
  const on = AGENT_KEYS.filter(
    (k) => scheduleOf(setup, k).on && isDue(scheduleOf(setup, k), now, []),
  );
  if (!on.length) return;
  const holidays = await holidaysOf(owner.companyId);
  const due = on.filter((k) => isDue(scheduleOf(setup, k), now, holidays));
  if (!due.length) return;
  const waiting = await waitingFor(owner, due);
  for (const agent of due) {
    const schedule = scheduleOf(setup, agent);
    // Only the caller that marks the day makes its run.
    const { count } = await db.hiringAgentSetup.updateMany({
      where: {
        ...owner,
        [`schedules.${agent}.lastDay`]: { notIn: [now.day] },
      },
      data: { [`schedules.${agent}.lastDay`]: now.day },
    });
    if (!count) continue;
    const busy = await db.hiringAgentRun.count({
      where: { ...owner, agent, status: { in: LIVE } },
    });
    if (!busy)
      await createRun(
        owner,
        agent,
        'AUTO',
        waiting[agent],
        schedule.openingIds,
        schedule.limit,
      );
  }
}

/** The next run for the lead's computer, or null. One at a time. */
export async function claimRun(
  owner: AgentOwner,
): Promise<{ run: HiringAgentRun | null; busy: boolean }> {
  await saveSetup(owner, { checkedAt: nowIso() });
  await closeStaleRuns(owner);
  await queueDueRuns(owner);
  if (await db.hiringAgentRun.count({ where: { ...owner, status: 'RUNNING' } }))
    return { run: null, busy: true };
  const queued: HiringAgentRun[] = await db.hiringAgentRun.findMany({
    where: { ...owner, status: 'QUEUED' },
    orderBy: { queuedAt: 'asc' },
  });
  for (const run of queued) {
    const at = nowIso();
    const { count } = await db.hiringAgentRun.updateMany({
      where: { id: run.id, status: 'QUEUED' },
      data: { status: 'RUNNING', startedAt: at, updatedAt: at },
    });
    if (count) return { run: { ...run, status: 'RUNNING' }, busy: false };
  }
  return { run: null, busy: false };
}

const text = (value: unknown, max: number) =>
  typeof value === 'string' ? value.trim().slice(0, max) || null : null;

const VERDICTS: HiringAgentVerdict[] = ['YES', 'MAYBE', 'NO', 'UNSURE'];

/**
 * Takes what the computer found so far. Results add up over several calls,
 * and one for the same person replaces the earlier one.
 */
export async function reportRun(
  owner: AgentOwner,
  runId: string,
  input: Record<string, unknown>,
): Promise<HiringAgentRun> {
  const run: HiringAgentRun | null = await db.hiringAgentRun.findFirst({
    where: { id: runId, ...owner },
  });
  if (!run) throw new AgentError(404, 'No such run.');
  if (run.status !== 'RUNNING') return run;

  const at = nowIso();
  const raw = Array.isArray(input.results) ? input.results : [];
  const results: HiringAgentResult[] = raw.map((r) => {
    const reason = text(r?.reason, 300);
    if (
      typeof r?.applicationId !== 'string' ||
      !VERDICTS.includes(r?.verdict) ||
      !reason
    )
      throw new AgentError(
        400,
        `Each result needs applicationId, verdict (${VERDICTS.join(', ')}) and reason.`,
      );
    const score = typeof r.score === 'number' ? r.score : null;
    if (score !== null && !(score >= 0 && score <= 10))
      throw new AgentError(400, 'A score is from 0 to 10.');
    return {
      applicationId: r.applicationId,
      verdict: r.verdict,
      reason,
      score,
      at,
    };
  });
  if (results.length) {
    const ids = Array.from(new Set(results.map((r) => r.applicationId)));
    const known: Array<{ id: string }> = await db.jobApplication.findMany({
      where: {
        id: { in: ids },
        companyId: owner.companyId,
        openingId: { in: run.openingIds },
      },
      select: { id: true },
    });
    const missing = ids.filter((id) => !known.some((a) => a.id === id));
    if (missing.length)
      throw new AgentError(
        400,
        `Not in this run's roles: ${missing.slice(0, 5).join(', ')}.`,
      );
  }
  const leftOut = (Array.isArray(input.leftOut) ? input.leftOut : [])
    .map((p): HiringAgentLeftOut | null => {
      const name = text(p?.name, 120);
      const reason = text(p?.reason, 300);
      return name && reason ? { name, role: text(p?.role, 140), reason } : null;
    })
    .filter((p): p is HiringAgentLeftOut => !!p);

  const ended =
    input.status === 'DONE' || input.status === 'FAILED' ? input.status : null;
  const merged = new Map(
    [...run.results, ...results].map((r) => [r.applicationId, r]),
  );
  const { count } = await db.hiringAgentRun.updateMany({
    // Stopped on the page in the meantime: leave it stopped.
    where: { id: run.id, status: 'RUNNING' },
    data: {
      results: Array.from(merged.values()).slice(0, MAX_AGENT_PEOPLE * 2),
      leftOut: [...run.leftOut, ...leftOut].slice(0, MAX_AGENT_PEOPLE),
      step: ended ? null : (text(input.step, 120) ?? run.step ?? null),
      summary: text(input.summary, 600) ?? run.summary ?? null,
      ...(ended && { status: ended, finishedAt: at }),
      updatedAt: at,
    },
  });
  if (!count) return { ...run, status: 'CANCELLED' };
  return {
    ...run,
    status: ended ?? 'RUNNING',
    results: Array.from(merged.values()),
  };
}

/* ----------------------------------- page --------------------------------- */

const roleView = (o: JobOpening): Omit<AgentRole, 'waiting'> => ({
  id: o.id,
  title: o.title,
  hiringLeadId: o.hiringLeadId ?? null,
  replyToLead: o.replyToLead ?? true,
});

/** Everything the Agents page shows. `runId` opens an earlier run. */
export async function loadAgents(
  owner: AgentOwner,
  runId: string | null,
): Promise<AgentsPage> {
  await closeStaleRuns(owner);
  const [setup, waiting, holidays, sentToday, runs] = await Promise.all([
    setupOf(owner),
    waitingFor(owner, AGENT_KEYS),
    holidaysOf(owner.companyId),
    emailsSentToday(owner.companyId),
    Promise.all(
      AGENT_KEYS.map(
        (agent): Promise<HiringAgentRun[]> =>
          db.hiringAgentRun.findMany({
            where: { ...owner, agent },
            orderBy: { queuedAt: 'desc' },
            take: PAST_RUNS,
          }),
      ),
    ),
  ]);
  const now = localNow(TIMEZONE);

  const agents: AgentView[] = AGENT_KEYS.map((key, i) => {
    const schedule = scheduleOf(setup, key);
    const { roles, needRules, people } = waiting[key];
    const own = runs[i];
    return {
      key,
      schedule,
      nextRun: nextRunDay(schedule, now, holidays),
      roles: roles.map((o) => ({
        ...roleView(o),
        waiting: AGENT_META[key].stage
          ? people.filter((a) => a.openingId === o.id).length
          : null,
      })),
      needRules,
      runs: own.map(({ id, status, trigger, queuedAt, finishedAt }) => ({
        id,
        status,
        trigger,
        queuedAt,
        finishedAt,
      })),
      shown:
        own.find((r) => r.id === runId) ??
        own.find((r) => isLive(r)) ??
        own.find((r) => r.status !== 'CANCELLED' || r.results.length) ??
        null,
    };
  });

  const ids = agents.flatMap((a) =>
    (a.shown?.results ?? []).map((r) => r.applicationId),
  );
  const applications: JobApplication[] = ids.length
    ? await db.jobApplication.findMany({
        where: { id: { in: ids }, companyId: owner.companyId },
      })
    : [];
  const openings: JobOpening[] = applications.length
    ? await db.jobOpening.findMany({
        where: {
          id: { in: Array.from(new Set(applications.map((a) => a.openingId))) },
        },
      })
    : [];
  return {
    agents,
    applications,
    openings: openings.map(roleView),
    checkedAt: setup?.checkedAt ?? null,
    sentToday,
    dayOff: nextDayOff(now.day, holidays),
  };
}
