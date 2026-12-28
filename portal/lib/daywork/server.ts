import { db } from '@/lib/mongodb/db-client';
import type { SessionUser } from '@/lib/permissions/server';
import { syncTaskPoints } from '@/lib/progress/server';
import { localClock } from '@/lib/push/dayReminders';
import { celebrateWork } from '@/lib/wins/triggers';
import type { LinkCandidates } from '@/lib/worklogs/linker';
import { guessPlaces, linkCandidates } from '@/lib/worklogs/linker';
import { PERSONAL_COMPANY_ID, PERSONAL_TITLE } from '@/lib/worklogs/personal';
import { fitGoal } from '@/lib/workspace/goalFit';
import { dropDoneRunTasks } from '@/lib/workspace/goalRuns';
import {
  deletePersonalSpace,
  isPrivateTask,
} from '@/lib/workspace/personalSpace';
import type { Task, WorkPoint, WorkPointStatus } from '@/models/workspace';
import { OPEN_TASK_STATUSES, TASK_SIZE, TASK_STATUS } from '@/models/workspace';

/*
 * Tasks first: a task is the one thing a person plans and finishes, and
 * work points are what gets logged under it, by the person or by a bot. A
 * person's day is the tasks planned for it, the ones still pending from
 * before, and the ones worked on or finished that day. Nothing is carried
 * between days: an unfinished task stays pending until it is done or
 * archived. Server only.
 */

export const PERSONAL = PERSONAL_COMPANY_ID;

/** Closed: nothing more to do on it. */
export const CLOSED_STATUSES: string[] = [
  TASK_STATUS.DONE,
  TASK_STATUS.ARCHIVED,
  TASK_STATUS.IGNORED,
];

/**
 * Closed (done, failed, archived or let go): locked. Closed by the person,
 * nothing automatic can change its status or log under it any more: not
 * Claude (log_work and the task tools), a bot, a feature or a phone's stale
 * offline queue. Only the person opens it again, by changing its status in
 * the app (`moveTask(..., { reopen: true })`), and work logged on it
 * afterwards goes on a new task that follows it (lib/mcp/daywork.ts).
 * Closed by a bot, a bot may still open it again within BOT_REOPEN_MS of
 * closing it (botMayReopen); after that it is locked the same way.
 */
export const isLocked = (task: Pick<Task, 'status'>) =>
  CLOSED_STATUSES.includes(task.status);

/** How long a bot may open again a task a bot closed: one day. */
export const BOT_REOPEN_MS = 24 * 60 * 60 * 1000;

/**
 * Who closed a closed task: `person`, or the bot (`claude`, `meet`,
 * `payments`, ...). Tasks closed before this was kept go by the latest
 * point on them, and count as the person's when nothing says otherwise.
 */
export async function closedByOf(task: Task): Promise<string> {
  if (task.closedBy) return task.closedBy;
  const last: WorkPoint | null = await db.workPoint.findFirst({
    where:
      task.status === TASK_STATUS.ARCHIVED
        ? { taskId: task.id }
        : { taskId: task.id, status: { notIn: [null] } },
    orderBy: { at: 'desc' },
  });
  return last?.by || 'person';
}

/**
 * A bot (`by`) may change this closed task: a bot closed it, under a day
 * ago. Done, failed and archived go by the same rule.
 */
export async function botMayReopen(task: Task, by: string = 'claude') {
  if (!isLocked(task) || by === 'person') return false;
  const closed = Date.parse(String(closedAtOf(task) ?? ''));
  if (!Number.isFinite(closed) || Date.now() - closed > BOT_REOPEN_MS)
    return false;
  return (await closedByOf(task)) !== 'person';
}

/** When a closed task was closed (older tasks: finished or last changed). */
export const closedAtOf = (
  task: Pick<Task, 'closedAt' | 'completedAt' | 'updatedAt'>,
) => task.closedAt ?? task.completedAt ?? task.updatedAt ?? null;

/**
 * A change made before the task was closed and only sent now (a phone's
 * offline queue): it must not open the task again. `madeAt` is when the
 * person made the change on their device.
 */
export const madeBeforeClosed = (task: Task, madeAt: unknown) => {
  if (!isLocked(task) || typeof madeAt !== 'string') return false;
  const made = Date.parse(madeAt);
  const closed = Date.parse(String(closedAtOf(task) ?? ''));
  return Number.isFinite(made) && Number.isFinite(closed) && made < closed;
};

/** A closed task something other than the person tried to change. */
export class TaskLockedError extends Error {
  constructor(public task: Task) {
    super(
      `"${task.title}" is ${lockedWord(task)}, so it is locked: only the person can open it again, from the app (a bot only within a day of a bot closing it). Log new work on a new task.`,
    );
    this.name = 'TaskLockedError';
  }
}

/** How a closed task stands, in a word. */
export const lockedWord = (task: Pick<Task, 'status' | 'failedOn'>) =>
  task.status === TASK_STATUS.DONE
    ? 'done'
    : isFailed(task)
      ? 'failed'
      : 'archived';

/** Archived or let go: kept for Your tasks, never shown on a day. */
export const isPutAway = (task: Pick<Task, 'status'>) =>
  task.status === TASK_STATUS.ARCHIVED || task.status === TASK_STATUS.IGNORED;

/** Marked failed: closed, so it never moves on, but kept on its own day. */
export const isFailed = (task: Pick<Task, 'status' | 'failedOn'>) =>
  task.status === TASK_STATUS.IGNORED && !!task.failedOn;

/**
 * Still open and planned for a later day (moved to next week, say): it is
 * off this day even when notes were written under it here.
 */
export const shiftedLater = (
  task: Pick<Task, 'status' | 'forDate'>,
  date: string,
) =>
  !!task.forDate &&
  task.forDate > date &&
  (OPEN_TASK_STATUSES as string[]).includes(task.status);

/** The days a failed task stays on: its own day and the day it failed. */
export const failedOnDay = (
  task: Pick<Task, 'status' | 'failedOn' | 'forDate'>,
  date: string,
) => isFailed(task) && (task.failedOn === date || task.forDate === date);

/** A point status, or the two a person can also set on a task. Failed
 * closes it on its day (IGNORED with `failedOn`); it never moves on. */
export type TaskMove = WorkPointStatus | 'todo' | 'archived';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const isDay = (value: unknown): value is string =>
  typeof value === 'string' && DAY.test(value);

export async function timezoneOf(userId: string): Promise<string | null> {
  const user = await db.user.findFirst({
    where: { id: userId },
    select: { timezone: true },
  });
  return user?.timezone ?? null;
}

/** The person's own today, in their timezone. */
export async function todayOf(userId: string) {
  return localClock(await timezoneOf(userId), new Date()).date;
}

/** When a day starts and ends in the person's timezone, as UTC ISO times. */
export function dayRange(timezone: string | null, date: string) {
  const noon = new Date(`${date}T12:00:00Z`);
  const local = localClock(timezone, noon);
  const offset =
    Date.parse(`${local.date}T00:00:00Z`) +
    local.minutes * 60000 -
    noon.getTime();
  const start = Date.parse(`${date}T00:00:00Z`) - offset;
  return {
    start: new Date(start).toISOString(),
    end: new Date(start + 86400000 - 1).toISOString(),
  };
}

/** Their own work: written by them, or theirs to do. */
export const isMine = (task: Task, userId: string) =>
  task.ownerId === userId ||
  task.createdById === userId ||
  (task.assigneeIds ?? []).includes(userId);

/**
 * Seen by its owner only: not placed yet, or under the old made-up
 * Personal. Tasks in a PERSONAL are kept to their owner by being in it
 * (isPrivateTask also counts those).
 */
export const isOwnerOnly = (task: Pick<Task, 'companyId' | 'projectId'>) =>
  !task.projectId && (!task.companyId || task.companyId === PERSONAL);

/** Tasks a person can see as theirs. */
export const mineWhere = (userId: string) => ({
  OR: [{ ownerId: userId }, { assigneeIds: userId }],
});

const nowIso = () => new Date().toISOString();

/**
 * A finished task the same words still name: one finished in the last day.
 * Words that match an older finished task are new work (a daily habit), so
 * they get a task of their own instead of opening the old one again and
 * taking it off the day it was finished.
 */
export const stillNamedByWords = (task: Task) =>
  task.status !== TASK_STATUS.DONE ||
  (!!task.completedAt &&
    Date.now() - new Date(task.completedAt as any).getTime() < 86400000);

/**
 * Moves a task: to do, under way, paused (started, then back to do),
 * blocked or waiting, done, not done (it stays open) or archived, with a
 * work point that says so.
 */
export async function moveTask(
  task: Task,
  to: TaskMove,
  options: {
    userId: string;
    /** `person`, `claude` or another bot. */
    by?: string;
    note?: string;
    /** The day the point is logged on; the person's today by default. */
    date?: string;
    /** False when a point that says so is already on the task. */
    log?: boolean;
    /**
     * Lets a closed task change: only for the person's own change in the
     * app, or a feature opening a task it closed itself. Without it a
     * closed task throws TaskLockedError (see isLocked), unless a bot
     * (`by`) closed it under a day ago and a bot is changing it.
     */
    reopen?: boolean;
  },
): Promise<Task> {
  const { userId } = options;
  const by = options.by ?? 'person';
  if (isLocked(task) && !options.reopen && !(await botMayReopen(task, by)))
    throw new TaskLockedError(task);
  const date = options.date ?? (await todayOf(userId));
  const at = nowIso();
  const data: Partial<Task> = { updatedAt: at, flag: null };
  const done = to === 'done';
  // Failed before and now moved on to something else: no longer failed, and
  // a goal day it failed is no longer missed (one carried on stays missed).
  if (to !== 'failed' && task.failedOn) {
    data.failedOn = null;
    if (
      task.goalMissed &&
      !task.goalMissed.movedTo &&
      !task.goalMissed.mergedInto
    )
      data.goalMissed = null;
  }
  if (done) {
    data.status = TASK_STATUS.DONE;
    if (task.status !== TASK_STATUS.DONE) {
      data.completedAt = at;
      data.completedByIds = [userId];
      // Whoever did it shares its points.
      data.assigneeIds = Array.from(
        new Set([...(task.assigneeIds ?? []), userId]),
      );
    }
  } else {
    data.completedAt = null;
    data.completedByIds = [];
    if (to === 'archived') data.status = TASK_STATUS.ARCHIVED;
    else if (to === 'failed') {
      // Closed on this day for good: it is not carried to the next one. A
      // goal's task misses the goal's day, so the goal shows failed there.
      data.status = TASK_STATUS.IGNORED;
      data.failedOn = date;
      if (task.goalId)
        data.goalMissed = {
          day: task.forDate ?? date,
          at,
          byId: userId,
          movedTo: null,
          mergedInto: null,
        };
    } else if (to === 'todo') data.status = TASK_STATUS.TODO;
    else if (to === 'paused') {
      // Started, then put down: to do again, marked so it reads as paused.
      data.status = TASK_STATUS.TODO;
      data.flag = 'paused';
    } else if (to === 'not_done')
      // Not done today: it stays to do (or under way) for another day.
      data.status =
        task.status === TASK_STATUS.IN_PROGRESS ||
        task.status === TASK_STATUS.IN_REVIEW
          ? task.status
          : TASK_STATUS.TODO;
    else {
      data.status =
        task.status === TASK_STATUS.IN_REVIEW
          ? TASK_STATUS.IN_REVIEW
          : TASK_STATUS.IN_PROGRESS;
      if (to === 'blocked' || to === 'waiting') data.flag = to;
    }
    if (
      (data.status === TASK_STATUS.IN_PROGRESS || to === 'doing') &&
      !task.startedAt
    )
      data.startedAt = at;
  }
  // When it was closed: a change made before then (a phone's offline
  // queue) cannot open it again (madeBeforeClosed).
  const closes = CLOSED_STATUSES.includes(data.status ?? task.status);
  const stillClosed = closes && data.status === task.status;
  data.closedAt = closes
    ? stillClosed && task.closedAt
      ? task.closedAt
      : at
    : null;
  // Who closed it: a bot may open again only what a bot closed.
  data.closedBy = closes
    ? stillClosed && task.closedBy
      ? task.closedBy
      : by
    : null;
  let updated: Task = await db.task.update({ where: { id: task.id }, data });
  // Linking a goal and counting points come after the move is saved and
  // must not stop its point from being logged: a throw here used to leave a
  // task done with no "done" in its history, and the person saw an error.
  if (updated.projectId) {
    if (done)
      updated = await fitGoal(updated).catch((error) => {
        console.error('moveTask: goal fit failed', task.id, error);
        return updated;
      });
    await syncTaskPoints(updated).catch((error) =>
      console.error('moveTask: points sync failed', task.id, error),
    );
  }
  if (
    options.log !== false &&
    (to !== 'todo' || task.status !== TASK_STATUS.TODO)
  )
    await addPoint({
      task: updated,
      userId,
      date,
      text: options.note?.trim() ?? '',
      status: to === 'todo' || to === 'archived' ? null : to,
      by,
      ...(to === 'archived' && !options.note && { text: 'Archived' }),
      ...(to === 'todo' && !options.note && { text: 'Opened again' }),
    });
  return updated;
}

/**
 * Puts a task back in step with its points after one that set its status
 * was deleted or moved away: it takes the status of its latest point that
 * has one, or is to do again when none has. Nothing new is logged.
 */
export async function settleFromPoints(task: Task, removed: WorkPoint) {
  if (!removed.status || task.status === TASK_STATUS.ARCHIVED) return task;
  // A closed task opens again only when the point taken away is the one
  // that closed it (the person undoing their own done or failed); taking
  // away an older point leaves it closed.
  if (
    isLocked(task) &&
    !(removed.status === 'done' && task.status === TASK_STATUS.DONE) &&
    !(removed.status === 'failed' && isFailed(task))
  )
    return task;
  const rest: WorkPoint[] = await db.workPoint.findMany({
    where: { taskId: task.id },
    orderBy: { at: 'asc' },
  });
  const latest = rest.filter((p) => p.status).at(-1);
  // A later status still speaks for the task: nothing changes.
  if (latest && latest.at >= removed.at) return task;
  return moveTask(task, latest?.status ?? 'todo', {
    userId: latest?.userId ?? removed.userId,
    date: latest?.date ?? removed.date,
    log: false,
    // Only ever from the person deleting or moving their own point.
    reopen: true,
  });
}

/** Logs one work point under a task. */
export async function addPoint(input: {
  task: Pick<Task, 'id' | 'companyId' | 'projectId'>;
  userId: string;
  date: string;
  text: string;
  status?: WorkPointStatus | null;
  by?: string;
  at?: string;
}): Promise<WorkPoint> {
  const at = input.at ?? nowIso();
  const point: WorkPoint = await db.workPoint.create({
    data: {
      taskId: input.task.id,
      userId: input.userId,
      date: input.date,
      text: input.text.trim().slice(0, 500),
      status: input.status ?? null,
      by: input.by ?? 'person',
      at,
      isPrivate: await isPrivateTask(input.task),
      createdAt: at,
      updatedAt: at,
    },
  });
  // Streaks, levels and badges this may have earned (lib/wins).
  celebrateWork(input.userId);
  return point;
}

/** Where a person put a task, or asked it to be guessed. */
export type PlaceInput =
  | { projectId: string }
  | { companyId: string }
  | { personal: true }
  | { none: true };

/** A place sent by a screen, if it is one. */
export function readPlace(value: any): PlaceInput | null {
  if (!value || typeof value !== 'object') return null;
  if (value.personal === true) return { personal: true };
  if (value.none === true) return { none: true };
  if (typeof value.projectId === 'string')
    return { projectId: value.projectId };
  if (typeof value.companyId === 'string')
    return { companyId: value.companyId };
  return null;
}

export const TASK_MOVES: TaskMove[] = [
  'todo',
  'doing',
  'paused',
  'done',
  'not_done',
  'failed',
  'blocked',
  'waiting',
  'archived',
];

/** A place as task fields, checked against what the person can reach. */
export function placeFields(
  place: PlaceInput,
  candidates: LinkCandidates,
): Pick<Task, 'companyId' | 'projectId' | 'placedBy'> | null {
  if ('personal' in place) {
    // Their own PERSONAL project; the old made-up place until it is made.
    const personal = candidates.projects.find((p) => p.isPersonal);
    return {
      companyId: personal?.companyId ?? PERSONAL,
      projectId: (personal?.id ?? null) as any,
      placedBy: 'personal',
    };
  }
  if ('none' in place)
    return {
      companyId: null as any,
      projectId: null as any,
      placedBy: 'user',
    };
  if ('projectId' in place) {
    const project = candidates.projects.find((p) => p.id === place.projectId);
    return project
      ? {
          companyId: project.companyId,
          projectId: project.id,
          placedBy: 'user',
        }
      : null;
  }
  const company = candidates.companies.find((c) => c.id === place.companyId);
  // Company work goes in its CORE project.
  return company
    ? {
        companyId: company.id,
        projectId: (company.coreProjectId ?? null) as any,
        placedBy: 'user',
      }
    : null;
}

/**
 * Places tasks that were not placed by hand from their words: Personal when
 * written so ("p: …", "P - …", "personal: …"), else a project, or a company
 * alone. Returns the tasks as saved.
 */
export async function placeByWords(
  tasks: Task[],
  candidates: LinkCandidates,
): Promise<Task[]> {
  const unplaced = tasks.filter((t) => !t.placedBy || t.placedBy === 'auto');
  const out = new Map(tasks.map((t) => [t.id, t]));
  for (const task of unplaced.filter((t) => PERSONAL_TITLE.test(t.title)))
    out.set(
      task.id,
      await db.task.update({
        where: { id: task.id },
        data: {
          ...placeFields({ personal: true }, candidates)!,
          updatedAt: nowIso(),
        },
      }),
    );
  const open = unplaced.filter(
    (t) =>
      !PERSONAL_TITLE.test(t.title) &&
      t.title.replace(/[^\p{L}\p{N}]/gu, '').length >= 3,
  );
  if (!open.length) return tasks.map((t) => out.get(t.id) ?? t);
  const guesses = await guessPlaces(
    open.map((t) => ({ key: t.id, text: t.title })),
    candidates,
  );
  for (const task of open) {
    const guess = guesses.get(task.id);
    const companyId = guess?.companyId ?? null;
    const projectId = guess?.projectId ?? null;
    if (
      (task.companyId || null) === companyId &&
      (task.projectId || null) === projectId &&
      task.placedBy === 'auto'
    )
      continue;
    if (!guess && !task.placedBy) continue;
    out.set(
      task.id,
      await db.task.update({
        where: { id: task.id },
        data: {
          companyId,
          projectId,
          placedBy: guess ? 'auto' : null,
          updatedAt: nowIso(),
        },
      }),
    );
  }
  return tasks.map((t) => out.get(t.id) ?? t);
}

/** A new task on the person's day sheet, after `afterId` when given. */
export async function createDayTask(
  user: SessionUser,
  input: {
    title: string;
    /** Its day; none keeps it for later, in Your tasks' Upcoming. */
    date: string | null;
    place?: PlaceInput | null;
    afterId?: string | null;
    by?: string;
    status?: TaskMove;
  },
  candidates?: LinkCandidates,
): Promise<Task> {
  const at = nowIso();
  const reach = candidates ?? (await linkCandidates(user));
  const placed = input.place ? placeFields(input.place, reach) : null;
  const order = await orderAfter(user.id, input.date, input.afterId);
  let task: Task = await db.task.create({
    data: {
      companyId: placed?.companyId ?? null,
      projectId: placed?.projectId ?? null,
      placedBy: placed?.placedBy ?? null,
      title: input.title.trim().slice(0, 200),
      size: TASK_SIZE.MINOR,
      status: TASK_STATUS.TODO,
      assigneeIds: [user.id],
      ownerId: user.id,
      createdById: user.id,
      madeBy: input.by ?? 'person',
      forDate: input.date,
      order,
      createdAt: at,
      updatedAt: at,
    },
  });
  if (!placed && task.title) [task] = await placeByWords([task], reach);
  if (input.status && input.status !== 'todo')
    task = await moveTask(task, input.status, {
      userId: user.id,
      by: input.by,
      date: input.date ?? undefined,
    });
  return task;
}

/** An order number that puts a new task right after another on a day. */
async function orderAfter(
  userId: string,
  date: string | null,
  afterId?: string | null,
): Promise<number> {
  const day: Task[] = await db.task.findMany({
    where: { ...mineWhere(userId), forDate: date },
    select: { id: true, order: true, createdAt: true },
  });
  const orderOf = (t: Task) =>
    typeof t.order === 'number'
      ? t.order
      : new Date(t.createdAt as any).getTime();
  const sorted = day.map(orderOf).sort((a, b) => a - b);
  const after = afterId ? day.find((t) => t.id === afterId) : undefined;
  if (!after) return (sorted.at(-1) ?? Date.now()) + 1000;
  const from = orderOf(after);
  const next = sorted.find((o) => o > from);
  return next === undefined ? from + 1000 : (from + next) / 2;
}

/**
 * Claude's open tasks that never got a day. log_work used to make project
 * tasks with no day, so once the day they were worked on had passed they
 * were on no day at all, and never showed as pending from before. Each
 * takes the day it was first worked on (or made), once.
 */
async function dayClaudeTasks(userId: string, timezone: string | null) {
  const loose: Task[] = await db.task.findMany({
    where: {
      AND: [
        mineWhere(userId),
        { madeBy: 'claude', forDate: null, status: { in: OPEN_TASK_STATUSES } },
      ],
    },
    take: 200,
  });
  if (!loose.length) return;
  const points: WorkPoint[] = await db.workPoint.findMany({
    where: { taskId: { in: loose.map((t) => t.id) } },
    orderBy: { at: 'asc' },
    take: 2000,
  });
  for (const task of loose) {
    const first = points.find((p) => p.taskId === task.id)?.date;
    const forDate = isDay(first)
      ? first
      : localClock(timezone, new Date(task.createdAt as any)).date;
    await db.task.update({ where: { id: task.id }, data: { forDate } });
  }
}

/**
 * A person's day: the tasks on it with their points and the places they
 * can go. On today it includes every task still pending from before.
 */
export async function loadDay(userId: string, date: string) {
  const user = { id: userId };
  const timezone = await timezoneOf(userId);
  const today = localClock(timezone, new Date()).date;
  if (date === today) await dayClaudeTasks(userId, timezone);
  // Finished on this day in the person's own timezone, not UTC's.
  const range = dayRange(timezone, date);
  const dayPoints: WorkPoint[] = await db.workPoint.findMany({
    where: { userId: user.id, date },
    orderBy: { at: 'asc' },
    take: 500,
  });
  const pointTaskIds = Array.from(new Set(dayPoints.map((p) => p.taskId)));
  const ors: Record<string, unknown>[] = [
    { forDate: date },
    { completedAt: { gte: range.start, lte: range.end } },
    // Failed on this day: it stays on it.
    { failedOn: date },
  ];
  if (date === today)
    ors.push({
      forDate: { lt: date },
      status: { in: OPEN_TASK_STATUSES },
    });
  const [planned, worked]: [Task[], Task[]] = await Promise.all([
    db.task.findMany({
      where: { AND: [mineWhere(user.id), { OR: ors }] },
      take: 300,
    }),
    pointTaskIds.length
      ? db.task.findMany({ where: { id: { in: pointTaskIds } } })
      : [],
  ]);
  const byId = new Map<string, Task>();
  for (const t of [...planned, ...worked]) byId.set(t.id, t);
  // A goal's own task left open for a run the person already did under
  // another task goes, instead of showing as pending from before.
  if (date === today)
    for (const id of Array.from(
      await dropDoneRunTasks(Array.from(byId.values())).catch(
        () => new Set<string>(),
      ),
    ))
      byId.delete(id);
  const tasks = Array.from(byId.values())
    // Archived (or let go) tasks are off the day; Your tasks brings them back.
    // Failed ones stay on their own day.
    .filter((t) => !isPutAway(t) || failedOnDay(t, date))
    // Moved on to a later day: it shows there, not here.
    .filter((t) => !shiftedLater(t, date))
    // Someone else's task without a project is not theirs to see.
    .filter((t) => !isOwnerOnly(t) || isMine(t, user.id));
  const ids = tasks.map((t) => t.id);
  const points: WorkPoint[] = ids.length
    ? await db.workPoint.findMany({
        where: { taskId: { in: ids } },
        orderBy: { at: 'asc' },
        take: 1500,
      })
    : [];
  return {
    date,
    today,
    tasks: sortDay(tasks),
    // Others' private points stay theirs.
    points: points.filter((p) => !p.isPrivate || p.userId === user.id),
  };
}

/** A task's line on a day: its words and how it stands. */
export type DayLine = {
  text: string;
  status: WorkPointStatus | 'archived' | null;
  /** The goal it was for missed this day (a red star on the day). */
  goalMissed?: boolean;
};

/** How a task stands on a day, as the day sheet shows it. */
function lineStatus(task: Task, dayPoints: WorkPoint[]): DayLine['status'] {
  if (task.status === TASK_STATUS.DONE) return 'done';
  if (isFailed(task)) return 'failed';
  if (
    task.status === TASK_STATUS.ARCHIVED ||
    task.status === TASK_STATUS.IGNORED
  )
    return 'archived';
  if (task.flag) return task.flag;
  if (
    task.status === TASK_STATUS.IN_PROGRESS ||
    task.status === TASK_STATUS.IN_REVIEW
  )
    return 'doing';
  return dayPoints.filter((p) => p.status).at(-1)?.status === 'not_done'
    ? 'not_done'
    : null;
}

/**
 * Each day's lines from `from` to `to` (YYYY-MM-DD), for the list of days
 * beside the open one: the same tasks loadDay puts on each day.
 */
export async function loadDays(userId: string, from: string, to: string) {
  const timezone = await timezoneOf(userId);
  const today = localClock(timezone, new Date()).date;
  const start = dayRange(timezone, from).start;
  const end = dayRange(timezone, to).end;
  if (today >= from && today <= to) await dayClaudeTasks(userId, timezone);
  const points: WorkPoint[] = await db.workPoint.findMany({
    where: { userId, date: { gte: from, lte: to } },
    orderBy: { at: 'asc' },
    take: 5000,
  });
  const ors: Record<string, unknown>[] = [
    { forDate: { gte: from, lte: to } },
    { completedAt: { gte: start, lte: end } },
    { failedOn: { gte: from, lte: to } },
  ];
  if (today >= from && today <= to)
    ors.push({ forDate: { lt: today }, status: { in: OPEN_TASK_STATUSES } });
  const pointTaskIds = Array.from(new Set(points.map((p) => p.taskId)));
  const [planned, worked]: [Task[], Task[]] = await Promise.all([
    db.task.findMany({
      where: { AND: [mineWhere(userId), { OR: ors }] },
      take: 2000,
    }),
    pointTaskIds.length
      ? db.task.findMany({ where: { id: { in: pointTaskIds } } })
      : [],
  ]);
  const byId = new Map<string, Task>();
  for (const t of [...planned, ...worked])
    if (
      t.title?.trim() &&
      (!isPutAway(t) || isFailed(t)) &&
      (!isOwnerOnly(t) || isMine(t, userId))
    )
      byId.set(t.id, t);

  const onDay = new Map<string, Set<string>>();
  const put = (date: string | null | undefined, taskId: string) => {
    if (!isDay(date) || date < from || date > to) return;
    onDay.set(date, (onDay.get(date) ?? new Set()).add(taskId));
  };
  for (const task of Array.from(byId.values())) {
    if (isFailed(task)) {
      // Only on its own day and the day it failed, never later.
      put(task.forDate, task.id);
      put(task.failedOn, task.id);
      continue;
    }
    put(task.forDate, task.id);
    if (task.completedAt)
      put(
        localClock(timezone, new Date(task.completedAt as any)).date,
        task.id,
      );
    if (
      task.forDate &&
      task.forDate < today &&
      !CLOSED_STATUSES.includes(task.status)
    )
      put(today, task.id);
  }
  for (const point of points) {
    const task = byId.get(point.taskId);
    if (task && !isFailed(task) && !shiftedLater(task, point.date))
      put(point.date, point.taskId);
  }

  const days: Record<string, DayLine[]> = {};
  for (const [date, ids] of Array.from(onDay.entries()))
    days[date] = sortDay(Array.from(ids).map((id) => byId.get(id)!)).map(
      (task) => ({
        text: task.title,
        status: lineStatus(
          task,
          points.filter((p) => p.taskId === task.id && p.date === date),
        ),
        ...(task.goalMissed?.day === date && { goalMissed: true }),
      }),
    );
  return days;
}

const orderOf = (t: Task) =>
  typeof t.order === 'number'
    ? t.order
    : new Date(t.createdAt as any).getTime();

/** Pending from before first (oldest plan first), then the day in order. */
export const sortDay = (tasks: Task[]) =>
  tasks.slice().sort((a, b) => {
    const da = a.forDate ?? '';
    const db_ = b.forDate ?? '';
    if (da !== db_) return da.localeCompare(db_);
    return orderOf(a) - orderOf(b);
  });

/** Everyone whose day a task is on: its owner, maker and assignees. */
export const peopleOf = (task: Task) =>
  Array.from(
    new Set(
      [task.ownerId, task.createdById, ...(task.assigneeIds ?? [])].filter(
        (id): id is string => !!id,
      ),
    ),
  );

/**
 * Whose work a change to a task is: the person who made it when they are
 * on the task, else the person it is for. A lead ticking off a teammate's
 * task does not put it on the lead's own day.
 */
export const workerOf = (task: Task, editorId: string) =>
  isMine(task, editorId)
    ? editorId
    : (task.assigneeIds?.[0] ?? task.ownerId ?? editorId);

/**
 * Deletes a task for good, with everything that hangs off it: its work
 * points, its points on the ledger, and the plan step or follow-on task
 * that named it.
 */
export async function deleteTask(task: Task) {
  await db.task.delete({ where: { id: task.id } });
  await db.workPoint.deleteMany({ where: { taskId: task.id } });
  await syncTaskPoints(null, task.id);
  await db.task.updateMany({
    where: { followsId: task.id },
    data: { followsId: null },
  });
  const plans: { id: string; steps?: { taskId?: string | null }[] }[] =
    await db.plan.findMany({ where: { 'steps.taskId': task.id } });
  for (const plan of plans)
    await db.plan.update({
      where: { id: plan.id },
      data: {
        steps: (plan.steps ?? []).map((s) =>
          s.taskId === task.id ? { ...s, taskId: null } : s,
        ),
        updatedAt: nowIso(),
      },
    });
}

/**
 * For a task's status changed elsewhere (the task screens, a bot's task
 * tools): the move goes on its history, as the work of whoever it is for.
 */
export async function noteStatusChange(
  before: Task,
  after: Task,
  userId: string,
  by = 'person',
) {
  if (after.status === before.status) return;
  const worker = workerOf(after, userId);
  const date = await todayOf(worker);
  const status =
    after.status === TASK_STATUS.DONE
      ? ('done' as const)
      : after.status === TASK_STATUS.IN_PROGRESS ||
          after.status === TASK_STATUS.IN_REVIEW
        ? ('doing' as const)
        : null;
  let text = status
    ? after.status === TASK_STATUS.IN_REVIEW
      ? 'Ready for review'
      : ''
    : after.status === TASK_STATUS.TODO
      ? 'Opened again'
      : 'Archived';
  // Someone else moved it: their name goes on the point.
  if (worker !== userId) {
    const editor = await db.user.findFirst({
      where: { id: userId },
      select: { name: true, username: true },
    });
    const name = editor?.name || editor?.username || 'someone else';
    text = text
      ? `${text} (by ${name})`
      : `${status === 'done' ? 'Marked done' : 'Started'} by ${name}`;
  }
  await addPoint({ task: after, userId: worker, date, text, status, by });
}

/** One person's work on a project task on one day. */
export type ProjectWorkLine = {
  userId: string;
  date: string;
  projectId: string;
  taskId: string;
  text: string;
  /** Finished that day. */
  done: boolean;
};

/**
 * Who worked on which of these projects' tasks, day by day, from `from` to
 * `to` (YYYY-MM-DD), newest first: one line per person, task and day.
 * Private points never count.
 */
export async function projectWork(
  projectIds: string[],
  from: string,
  to?: string | null,
): Promise<ProjectWorkLine[]> {
  if (!projectIds.length) return [];
  const tasks: Pick<Task, 'id' | 'projectId' | 'title'>[] =
    await db.task.findMany({
      where: { projectId: { in: projectIds } },
      select: { id: true, projectId: true, title: true },
    });
  if (!tasks.length) return [];
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const points: WorkPoint[] = await db.workPoint.findMany({
    where: {
      taskId: { in: tasks.map((t) => t.id) },
      date: to ? { gte: from, lte: to } : { gte: from },
    },
    orderBy: { at: 'asc' },
    take: 20000,
  });
  const lines = new Map<string, ProjectWorkLine>();
  for (const point of points) {
    if (point.isPrivate) continue;
    const task = byId.get(point.taskId)!;
    const key = `${point.userId}|${point.taskId}|${point.date}`;
    const line = lines.get(key) ?? {
      userId: point.userId,
      date: point.date,
      projectId: task.projectId,
      taskId: task.id,
      text: task.title,
      done: false,
    };
    if (point.status) line.done = point.status === 'done';
    lines.set(key, line);
  }
  return Array.from(lines.values()).sort((a, b) =>
    b.date.localeCompare(a.date),
  );
}

/**
 * What goes when a person is deleted: the work only they could ever see
 * (personal and unplaced tasks, private points) and their rest days.
 * Company work stays, so company history keeps its numbers.
 */
export async function deletePersonalWork(userId: string) {
  const own: Task[] = await db.task.findMany({
    where: { ownerId: userId },
    take: 10000,
  });
  for (const task of own.filter(isOwnerOnly)) await deleteTask(task);
  await deletePersonalSpace(userId, deleteTask);
  await db.workPoint.deleteMany({ where: { userId, isPrivate: true } });
  await db.restDay.deleteMany({ where: { userId } });
}
