import {
  AssignError,
  assignTask,
  notifyNewAssignees,
} from '@/lib/daywork/assign';
import {
  botMayReopen,
  CLOSED_STATUSES,
  isLocked,
  isMine,
  lockedWord,
  noteStatusChange,
  stillNamedByWords,
} from '@/lib/daywork/server';
import { db } from '@/lib/mongodb/db-client';
import type { SessionUser } from '@/lib/permissions/server';
import { syncTaskPoints } from '@/lib/progress/server';
import { isAliasOf, sanitizeAliases } from '@/lib/worklogs/aliases';
import { isOnTeam } from '@/lib/worklogs/linker';
import { fitGoal } from '@/lib/workspace/goalFit';
import { attachToRun } from '@/lib/workspace/goalRuns';
import { addGoal, changeGoal, removeGoal } from '@/lib/workspace/goals';
import { updateGoalProgress } from '@/lib/workspace/goalTally';
import { completeGoalUntil, tickGoalDay } from '@/lib/workspace/goalTicks';
import { moveProject } from '@/lib/workspace/moveProject';
import {
  isPersonalCompany,
  PERSONAL_STAYS,
} from '@/lib/workspace/personalSpace';
import {
  canSeeProjectById,
  projectAccessFor,
} from '@/lib/workspace/projectAccessServer';
import {
  canCreateDirectly,
  createProject,
  requestProject,
} from '@/lib/workspace/projectRequests';
import {
  describeGoalSchedule,
  goalImage,
  PERIOD_LABELS,
  pickForDay,
  toDay,
} from '@/lib/workspace/projects';
import {
  completeScheduleRun,
  dayMentioned,
  matchSchedule,
} from '@/lib/workspace/scheduleRuns';
import {
  asDay,
  asEffort,
  checkParent,
  getPublicUsers,
  getWorkspaceForUser,
} from '@/lib/workspace/server';
import type {
  CompanyMember,
  Project,
  ProjectGoal,
  Task,
} from '@/models/workspace';
import {
  MEMBER_STATUS,
  PROJECT_EFFORT,
  PROJECT_STATUS,
  TASK_SIZE,
  TASK_STATUS,
} from '@/models/workspace';

import {
  GOAL_SCHEDULE_PROPS,
  parseSlot,
  PERIODS,
  weekday,
} from './goalSchedule';
import { findPlan } from './plans';
import { allowsInProject, companiesWith, type Tool, ToolError } from './shared';

/** What the person may do in a company. */
async function permissionsIn(user: SessionUser, companyId: string) {
  const workspace = await getWorkspaceForUser(user);
  return workspace.find((w) => w.company.id === companyId)?.permissions ?? [];
}

/*
 * Tools for running the workspace from a conversation: projects (effort and
 * parent), goals, and tasks shared by several people. Each works with the
 * person's own company permissions.
 */

const same = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

const text = (value: unknown, max: number) =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';

/**
 * A project by id or name where the person may do `permission`: from their
 * company permissions, or for tasks from being on the project's team.
 */
export async function findProject(
  user: SessionUser,
  ref: unknown,
  permission = 'tasks:create',
) {
  if (typeof ref !== 'string' || !ref.trim())
    throw new ToolError('Give a project id or name.');
  const workspace = await getWorkspaceForUser(user);
  const byCompany = new Map(workspace.map((w) => [w.company.id, w]));
  const [found, access] = await Promise.all([
    byCompany.size
      ? (db.project.findMany({
          where: {
            companyId: { in: Array.from(byCompany.keys()) },
            status: { notIn: [PROJECT_STATUS.ARCHIVED] },
          },
        }) as Promise<Project[]>)
      : ([] as Project[]),
    projectAccessFor(user, Array.from(byCompany.keys())),
  ]);
  // Only the projects they are on (and CORE, see workspace/projectAccess).
  const projects = found.filter((p) => access.canSee(p));
  const allowed = (p: Project) =>
    allowsInProject(
      byCompany.get(p.companyId)?.permissions,
      user,
      p,
      permission,
    );
  const byName = projects.filter(
    (p) => (p.id === ref.trim() || same(p.name, ref)) && allowed(p),
  );
  // Else a short name it goes by (AMZ for Anime Music Zone).
  const matches = byName.length
    ? byName
    : projects.filter((p) => isAliasOf(ref, p) && allowed(p));
  if (matches.length === 1) return matches[0];
  if (matches.length > 1)
    throw new ToolError(
      `More than one project is called "${ref}". Use its id: ${matches
        .map((p) => `${p.id} (${byCompany.get(p.companyId)?.company.name})`)
        .join(', ')}.`,
    );
  throw new ToolError(
    `No project "${ref}" where you can do that. Call get_context to see your projects.`,
  );
}

/**
 * A task by id where the person may do `permission`: from their company
 * permissions, or from being on its project's team.
 */
export async function findTask(
  user: SessionUser,
  ref: unknown,
  permission: string,
) {
  if (typeof ref !== 'string' || !ref.trim())
    throw new ToolError('Give the task id (from get_context or find_tasks).');
  const task: Task | null = await db.task.findFirst({
    where: { id: ref.trim() },
  });
  if (!task) throw new ToolError(`No task with id "${ref}".`);
  const workspace = await getWorkspaceForUser(user);
  const permissions = workspace.find(
    (w) => w.company.id === task.companyId,
  )?.permissions;
  const project: Project | null = await db.project.findFirst({
    where: { id: task.projectId },
  });
  if (
    !project ||
    !allowsInProject(permissions, user, project, permission) ||
    !(await canSeeProjectById(user, project))
  )
    throw new ToolError(
      'Only the people on its project (or a manager) can change that task.',
    );
  return task;
}

/** Active members of a company, with the fields used to find them. */
export async function companyPeople(companyId: string) {
  const members: CompanyMember[] = await db.companyMember.findMany({
    where: { companyId, status: MEMBER_STATUS.ACTIVE },
    select: { userId: true },
  });
  const users: {
    id: string;
    name?: string;
    username?: string;
    email?: string;
  }[] = await getPublicUsers(members.map((m) => m.userId));
  return users;
}

/**
 * People by "me", id, email, name or username (or a first name that only
 * one member has). Undefined when no list was given.
 */
export async function resolvePeople(
  user: SessionUser,
  companyId: string,
  refs: unknown,
): Promise<string[] | undefined> {
  if (refs === undefined || refs === null) return undefined;
  const list = (Array.isArray(refs) ? refs : [refs])
    .filter((r): r is string => typeof r === 'string' && !!r.trim())
    .slice(0, 20);
  if (!list.length) return [];
  const people = await companyPeople(companyId);
  const ids = list.map((ref) => {
    if (same(ref, 'me')) return user.id;
    const exact = people.filter(
      (p) =>
        p.id === ref.trim() ||
        same(p.email ?? '', ref) ||
        same(p.name ?? '', ref) ||
        same(p.username ?? '', ref),
    );
    if (exact.length === 1) return exact[0].id;
    const first = people.filter((p) =>
      same((p.name ?? '').split(/\s+/)[0] ?? '', ref),
    );
    if (first.length === 1 && !exact.length) return first[0].id;
    const found = exact.length ? exact : first;
    if (found.length > 1)
      throw new ToolError(
        `More than one person matches "${ref}": ${found
          .map((p) => `${p.name} <${p.email}>`)
          .join(', ')}. Use their email.`,
      );
    throw new ToolError(
      `No one called "${ref}" in this company. get_context lists its people.`,
    );
  });
  return Array.from(new Set(ids));
}

/** A goal of the project by id or title (and a part by id or label). */
export function resolveGoal(project: Project, ref: unknown, partRef?: unknown) {
  if (ref === undefined || ref === null || ref === '')
    return { goalId: null, goalPartId: null };
  const goals = project.goals ?? [];
  const wanted = String(ref);
  const goal =
    goals.find((g) => g.id === wanted || same(g.title, wanted)) ??
    (() => {
      const loose = goals.filter((g) =>
        g.title.toLowerCase().includes(wanted.trim().toLowerCase()),
      );
      return loose.length === 1 ? loose[0] : undefined;
    })();
  if (!goal)
    throw new ToolError(
      `${project.name} has no goal "${wanted}". Its goals: ${
        goals.map((g) => g.title).join(', ') ||
        'none yet (add one with set_goal)'
      }.`,
    );
  let goalPartId: string | null = null;
  if (partRef !== undefined && partRef !== null && partRef !== '') {
    const part = goal.parts?.find(
      (p) => p.id === partRef || same(p.label, String(partRef)),
    );
    if (!part)
      throw new ToolError(
        `The goal "${goal.title}" has no part "${partRef}". Its parts: ${
          goal.parts?.map((p) => p.label).join(', ') || 'none'
        }.`,
      );
    goalPartId = part.id;
  }
  return { goalId: goal.id, goalPartId };
}

/**
 * Status fields for moving a task to `status`; `by` is who did it, recorded
 * when it is finished.
 */
export const statusChange = (
  task: Task | null,
  status: TASK_STATUS,
  by?: string,
) => {
  const wasDone = task?.status === TASK_STATUS.DONE;
  const done = status === TASK_STATUS.DONE;
  return {
    status,
    completedAt: done
      ? wasDone
        ? task.completedAt
        : new Date().toISOString()
      : null,
    completedByIds: done
      ? wasDone
        ? (task.completedByIds ?? [])
        : by
          ? // Someone ticking off a task they are not on did not do it.
            !task || isMine(task, by)
            ? [by]
            : (task.assigneeIds ?? [])
          : []
      : [],
    // A status change clears waiting, blocked or paused, and says when it
    // was closed (lib/daywork/server isLocked).
    ...(task?.status !== status && { flag: null }),
    closedAt: CLOSED_STATUSES.includes(status)
      ? task?.status === status
        ? (task.closedAt ?? null)
        : new Date().toISOString()
      : null,
    // Only Claude's task tools use this: a task they close is bot-closed,
    // so a bot may open it again within a day (botMayReopen).
    closedBy: CLOSED_STATUSES.includes(status)
      ? task?.status === status
        ? (task.closedBy ?? null)
        : 'claude'
      : null,
  };
};

/**
 * Stops a bot (Claude's task tools) changing the status of a closed task:
 * the person closed it, or a bot did over a day ago. Only the person opens
 * it again, in the app.
 */
export async function assertOpenForBots(task: Task, status?: unknown) {
  if (status === undefined || status === task.status) return;
  if (isLocked(task) && !(await botMayReopen(task, 'claude')))
    throw new ToolError(
      `"${task.title}" is ${lockedWord(task)}, and only the person can open it again, from the app. Do not change it; log any further work with log_work, which puts it on a new task that follows this one.`,
    );
}

const TASK_STATUSES: TASK_STATUS[] = Object.values(TASK_STATUS).filter(
  (s) => s !== TASK_STATUS.ARCHIVED,
);

export type NewTask = {
  title: string;
  description?: unknown;
  major?: unknown;
  status?: unknown;
  assignees?: unknown;
  dueDate?: unknown;
  forDate?: unknown;
  goal?: unknown;
  goalPart?: unknown;
  /** The task (id or exact title, same project) this one follows on from. */
  follows?: unknown;
};

/** Creates a task in `project`; shared by add_task and log_work. */
export async function createTask(
  user: SessionUser,
  project: Project,
  input: NewTask,
) {
  const title = text(input.title, 200);
  if (!title) throw new ToolError('Give the task a title.');
  const forDate = asDay(input.forDate);
  const dueDate = asDay(input.dueDate);
  if (forDate === undefined || dueDate === undefined)
    throw new ToolError('Use YYYY-MM-DD for dates.');
  const status = TASK_STATUSES.includes(input.status as TASK_STATUS)
    ? (input.status as TASK_STATUS)
    : TASK_STATUS.TODO;
  const { goalId, goalPartId } = resolveGoal(
    project,
    input.goal,
    input.goalPart,
  );
  const assigneeIds = (await resolvePeople(
    user,
    project.companyId,
    input.assignees,
  )) ?? [user.id];
  const follows = text(input.follows, 200);
  const previous: Task | null = follows
    ? ((await db.task.findFirst({
        where: { id: follows, projectId: project.id },
      })) ??
      (await db.task.findFirst({
        where: { title: follows, projectId: project.id },
        orderBy: { createdAt: 'desc' },
      })))
    : null;
  if (follows && !previous)
    throw new ToolError(
      'The task it follows on from must be in the same project.',
    );
  const now = new Date().toISOString();
  const made: Task = await db.task.create({
    data: {
      companyId: project.companyId,
      projectId: project.id,
      title,
      description: text(input.description, 4000) || null,
      size: input.major ? TASK_SIZE.MAJOR : TASK_SIZE.MINOR,
      ...statusChange(null, status, user.id),
      assigneeIds,
      dueDate,
      forDate,
      goalId,
      goalPartId,
      ...(input.goal ? { goalChecked: true } : {}),
      ...(previous && { followsId: previous.id }),
      createdById: user.id,
      createdAt: now,
      updatedAt: now,
    },
  });
  // Linked to a scheduled goal, it takes the run it stands for (made ahead
  // of time, it counts for that day) instead of the goal making another.
  const task = await attachToRun(await fitGoal(made), { ahead: true });
  await syncTaskPoints(task);
  return task;
}

/** What a tool returns about a task. */
export async function describeTask(task: Task, project?: Project | null) {
  const people = await getPublicUsers(task.assigneeIds ?? []);
  const goal = project?.goals?.find((g) => g.id === task.goalId);
  return {
    id: task.id,
    title: task.title,
    status: task.status,
    project: project?.name ?? null,
    people: people.map((p: { name?: string }) => p.name),
    ...(task.forDate && { forDate: task.forDate }),
    ...(task.dueDate && { dueDate: task.dueDate }),
    ...(goal && { goal: goal.title }),
    ...(task.followsId && { follows: task.followsId }),
  };
}

const EFFORTS = Object.values(PROJECT_EFFORT);

/** A goal as the assistant reads it. */
export const goalView = (g: ProjectGoal, people?: Map<string, string>) => ({
  id: g.id,
  title: g.title,
  kind: g.kind ?? 'scheduled',
  target:
    g.kind === 'target'
      ? `${g.target} in total`
      : `${g.target} ${PERIOD_LABELS[g.period]}`,
  ...(g.kind !== 'target' && {
    tasks: g.makeTasks === false ? 'makes no tasks' : describeGoalSchedule(g),
  }),
  for: g.assigneeIds?.length
    ? g.assigneeIds.map((id) => people?.get(id) ?? id)
    : 'whole team',
  ...(g.achievedAt && { reached: g.achievedAt }),
  ...(g.planId && { planId: g.planId }),
  ...(g.image && { image: g.image }),
  ...(g.parts?.length && {
    parts: g.parts.map((p) => `${p.label}: ${p.target}`),
  }),
});

/** The goal fields the assistant passed, in a goal's shape. */
export async function goalFields(
  user: SessionUser,
  project: Project,
  args: any,
  existing?: ProjectGoal,
): Promise<Partial<ProjectGoal>> {
  const out: Partial<ProjectGoal> = {};
  if (args?.kind !== undefined) {
    if (!['scheduled', 'target'].includes(args.kind))
      throw new ToolError('Kind is scheduled or target.');
    out.kind = args.kind;
  }
  if (args?.title !== undefined) out.title = text(args.title, 120);
  if (args?.target !== undefined) out.target = Number(args.target);
  if (args?.period !== undefined) {
    if (!PERIODS.includes(args.period))
      throw new ToolError('Period is day, week, fortnight, month or quarter.');
    out.period = args.period;
  }
  if (args?.days !== undefined)
    out.days = (Array.isArray(args.days) ? args.days : [args.days]).map(
      weekday,
    );
  if (args?.monthDay !== undefined) out.monthDay = Number(args.monthDay);
  if (args?.slots !== undefined)
    out.slots = (Array.isArray(args.slots) ? args.slots : [args.slots]).map(
      parseSlot,
    );
  if (typeof args?.makeTasks === 'boolean') out.makeTasks = args.makeTasks;
  if (args?.image !== undefined) {
    const image = args.image ? goalImage(args.image) : null;
    if (args.image && !image)
      throw new ToolError('The image is a link to it, starting https://.');
    out.image = image;
  }
  if (args?.people !== undefined)
    out.assigneeIds =
      (await resolvePeople(user, project.companyId, args.people)) ?? [];
  if (Array.isArray(args?.parts))
    out.parts = args.parts.map((p: any) => ({
      // Keep a part's id when its label stays, so linked tasks still count.
      id: existing?.parts?.find((x) => same(x.label, String(p?.label ?? '')))
        ?.id as string,
      label: p?.label,
      target: p?.target,
    }));
  return out;
}

export const WORKSPACE_TOOLS: Tool[] = [
  {
    name: 'create_project',
    title: 'Create a project',
    description:
      'Creates a project in one of the person\'s companies, with them as its lead. Effort is how much work it takes to keep going (LOW, MEDIUM or HIGH). A project can sit under a parent project of the same company, e.g. "Lyrics videos" under "Music channel". Company owners create projects straight away and leads of a project add sub-projects under it; anyone else sends a request (say why in note) that an owner approves. Confirm the name with the person first.',
    inputSchema: {
      type: 'object',
      properties: {
        company: { type: 'string', description: 'Company id or name.' },
        name: { type: 'string' },
        description: { type: 'string' },
        aliases: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Short names the person uses for it, e.g. ["AMZ"] for Anime Music Zone (optional). Initials of a name of three words or more are known already.',
        },
        effort: { type: 'string', enum: EFFORTS },
        parent: {
          type: 'string',
          description: 'Parent project id or name (optional).',
        },
        note: {
          type: 'string',
          description:
            'Why the project is needed, shown to whoever approves a request.',
        },
      },
      required: ['company', 'name'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    run: async (user, args) => {
      const allowed = await companiesWith(user, 'projects:create');
      const ref = text(args?.company, 200);
      const company = Array.from(allowed.values()).find(
        (c) => c.id === ref || same(c.name, ref),
      );
      if (!company)
        throw new ToolError(
          `No company "${ref}" where you can create projects.`,
        );
      const name = text(args?.name, 120);
      if (!name) throw new ToolError('Give the project a name.');
      const effort = asEffort(args?.effort);
      if (effort === undefined)
        throw new ToolError('Effort is LOW, MEDIUM or HIGH.');
      const parent = args?.parent
        ? await findProject(user, args.parent, 'projects:read')
        : null;
      if (parent && parent.companyId !== company.id)
        throw new ToolError('The parent must be in the same company.');
      const input = {
        companyId: company.id,
        name,
        description: text(args?.description, 4000) || null,
        aliases: sanitizeAliases(args?.aliases),
        leadIds: [user.id],
        effort: effort ?? PROJECT_EFFORT.MEDIUM,
        parentId: parent?.id ?? null,
      };
      // Owners, and leads of the parent, create it; others ask for it.
      const access = { rolePermissions: await permissionsIn(user, company.id) };
      if (
        !(await canCreateDirectly(user, access, company.id, input.parentId))
      ) {
        const request = await requestProject(
          { ...input, note: text(args?.note, 1000) || null },
          user,
        );
        return {
          requested: {
            id: request.id,
            name: request.name,
            company: company.name,
            parent: parent?.name ?? null,
          },
          note: 'Only company owners (or leads of the parent project) create projects straight away, so this was sent to them as a request. The person becomes its lead once it is approved.',
        };
      }
      const project = await createProject(input, user.id);
      return {
        project: {
          id: project.id,
          name: project.name,
          company: company.name,
          effort: project.effort,
          parent: parent?.name ?? null,
        },
      };
    },
  },
  {
    name: 'update_project',
    title: 'Update a project',
    description:
      "Changes a project's effort (LOW, MEDIUM or HIGH), its parent project (empty string to take it out from under one), status, description or aliases (the short names the person uses for it, e.g. AMZ, so their tasks land in it).",
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: 'Project id or exact name.' },
        effort: { type: 'string', enum: EFFORTS },
        parent: { type: 'string', description: 'Parent project id or name.' },
        status: {
          type: 'string',
          enum: Object.values(PROJECT_STATUS).filter(
            (s) => s !== PROJECT_STATUS.ARCHIVED,
          ),
        },
        description: { type: 'string' },
        aliases: {
          type: 'array',
          items: { type: 'string' },
          description:
            'The full list of short names for it (replaces the old list; [] clears it).',
        },
      },
      required: ['project'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    run: async (user, args) => {
      const project = await findProject(user, args?.project, 'projects:edit');
      const data: Record<string, unknown> = {};
      if (args?.effort !== undefined) {
        const effort = asEffort(args.effort);
        if (effort === undefined)
          throw new ToolError('Effort is LOW, MEDIUM or HIGH.');
        data.effort = effort;
      }
      let parentName: string | null | undefined;
      if (args?.parent !== undefined) {
        const parent = args.parent
          ? await findProject(user, args.parent, 'projects:read')
          : null;
        const checked = await checkParent(
          project.companyId,
          project.id,
          parent?.id ?? null,
        );
        if (checked.error) throw new ToolError(checked.error);
        data.parentId = checked.parentId;
        parentName = parent?.name ?? null;
      }
      if (args?.status !== undefined) {
        if (
          !Object.values(PROJECT_STATUS).includes(args.status) ||
          args.status === PROJECT_STATUS.ARCHIVED
        )
          throw new ToolError('Unknown project status.');
        data.status = args.status;
      }
      if (typeof args?.description === 'string')
        data.description = text(args.description, 4000) || null;
      if (args?.aliases !== undefined)
        data.aliases = sanitizeAliases(args.aliases);
      if (!Object.keys(data).length)
        throw new ToolError(
          'Say what to change: effort, parent, status, description or aliases.',
        );
      const updated: Project = await db.project.update({
        where: { id: project.id },
        data: { ...data, updatedAt: new Date().toISOString() },
      });
      return {
        project: {
          id: updated.id,
          name: updated.name,
          effort: updated.effort ?? null,
          status: updated.status,
          ...(updated.aliases?.length && { aliases: updated.aliases }),
          ...(parentName !== undefined && { parent: parentName }),
        },
      };
    },
  },
  {
    name: 'move_project',
    title: 'Move a project to another company',
    description:
      "Moves a project, with its sub-projects, goals, tasks, scheduled tasks and results, to another of the person's companies. Confirm with the person first.",
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: 'Project id or exact name.' },
        company: { type: 'string', description: 'Company id or name.' },
      },
      required: ['project', 'company'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    run: async (user, args) => {
      const project = await findProject(user, args?.project, 'projects:edit');
      if (project.isCore)
        throw new ToolError(
          `${project.name} is its company's CORE project and stays with it.`,
        );
      const targets = await companiesWith(user, 'projects:create');
      const ref = text(args?.company, 200);
      const company = Array.from(targets.values()).find(
        (c) => c.id === ref || same(c.name, ref),
      );
      if (!company)
        throw new ToolError(`No company "${ref}" where you can add projects.`);
      if (company.id === project.companyId)
        throw new ToolError(`${project.name} is already in ${company.name}.`);
      if (
        (await isPersonalCompany(project.companyId)) ||
        (await isPersonalCompany(company.id))
      )
        throw new ToolError(PERSONAL_STAYS);
      const { moved } = await moveProject(project, company.id);
      return {
        project: project.name,
        company: company.name,
        ...(moved > 1 && { subProjects: moved - 1 }),
      };
    },
  },
  {
    name: 'set_goal',
    title: 'Set a goal',
    description:
      'Adds a goal to a project, or changes one (match it by id or title). Two kinds. scheduled (the default): a target per day, week, fortnight, month or quarter, e.g. "Release lyrics videos", 3 per week; it makes its own dated tasks ("for Fri 30") on its days, unless makeTasks is false. Weekly: days, e.g. ["Fri"] (none means one batch on Monday due by Sunday). Fortnightly (every other week from the week it is set): days the same way, e.g. ["Wed"]. Monthly and quarterly: slots, dates or nth weekdays, e.g. ["1", "21"] or ["1st Mon", "3rd Fri"], and for a quarter ["m1 1st", "m3 last Fri"] (none means one batch at the start of the period). Every done task linked to it counts in the period of the day it was for, so work done early for a later week fills that week, and a period that ends short counts as missed. Parts split a scheduled target, e.g. 9 shorts as 3 per channel. target: one number to reach, e.g. 1000 subscribers; it adds up from when it was set (update_goal_progress with done sets the total) and is kept as an achievement once reached. people: who it is for ("me", names or emails); leave out for the whole team, which is the usual for targets. plan links a repeating goal to a plan.',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: 'Project id or exact name.' },
        goal: {
          type: 'string',
          description:
            'Id or title of the goal to change; leave out to add one.',
        },
        kind: { type: 'string', enum: ['scheduled', 'target'] },
        title: { type: 'string' },
        target: {
          type: 'integer',
          minimum: 1,
          description:
            'Per period for scheduled; the number to reach for target.',
        },
        ...GOAL_SCHEDULE_PROPS,
        makeTasks: {
          type: 'boolean',
          description: 'Scheduled goals: false to make no tasks.',
        },
        people: {
          type: 'array',
          items: { type: 'string' },
          description: 'Who it is for; empty for the whole team.',
        },
        plan: { type: 'string', description: 'Plan id or title (optional).' },
        image: {
          type: 'string',
          description:
            'A link (https://) to an image for inspiration, shown on the goal; "" takes it off (optional).',
        },
        parts: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              label: { type: 'string' },
              target: { type: 'integer', minimum: 1 },
            },
            required: ['label', 'target'],
          },
        },
      },
      required: ['project'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    run: async (user, args) => {
      const project = await findProject(user, args?.project, 'projects:edit');
      const goals = project.goals ?? [];
      const existing = args?.goal
        ? goals.find((g) => g.id === args.goal || same(g.title, args.goal))
        : undefined;
      if (args?.goal && !existing)
        throw new ToolError(
          `${project.name} has no goal "${args.goal}". Leave goal out to add a new one.`,
        );
      if (!existing && !text(args?.title, 120))
        throw new ToolError('Give the new goal a title.');
      const fields = await goalFields(user, project, args, existing);
      if (args?.plan) {
        const plan = await findPlan(user, args.plan, true);
        if (plan.companyId !== project.companyId)
          throw new ToolError('The project must be in the plan’s company.');
        fields.planId = plan.id;
      }
      const saved = existing
        ? await changeGoal(project, existing.id, fields, user.id)
        : (
            await addGoal(
              project,
              { target: 1, period: 'week', ...fields },
              user.id,
            )
          ).goal;
      return {
        project: project.name,
        goal: saved ? goalView(saved) : null,
        added: !existing,
      };
    },
  },
  {
    name: 'remove_goal',
    title: 'Remove a goal',
    description:
      'Removes a goal from a project. Tasks worked on or past their day stay and stop counting towards it; its untouched tasks still to come are cleared. Confirm with the person first.',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: 'Project id or exact name.' },
        goal: { type: 'string', description: 'Goal id or title.' },
      },
      required: ['project', 'goal'],
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
    run: async (user, args) => {
      const project = await findProject(user, args?.project, 'projects:edit');
      const { goalId } = resolveGoal(project, args?.goal);
      const goal = project.goals?.find((g) => g.id === goalId);
      await removeGoal(project, goalId!, user.id);
      return { project: project.name, removed: goal?.title };
    },
  },
  {
    name: 'update_goal_progress',
    title: 'Update goal progress',
    description:
      'Adds progress to a goal by hand, for work no task tracks (followers gained, a reel posted from a phone, a sale). Use add for how much more was done (negative to take some back), or done to set the total for the period (for a target goal, the running total, e.g. done 640 for 640 subscribers); done tasks always count on their own, and finished tasks are matched to goals automatically. date picks the period (default today). A goal with parts needs the part.',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: 'Project id or exact name.' },
        goal: { type: 'string', description: 'Goal id or title.' },
        goalPart: { type: 'string', description: 'Part label of the goal.' },
        add: { type: 'integer', description: 'How much to add, e.g. 1.' },
        done: {
          type: 'integer',
          minimum: 0,
          description: "The period's total, instead of add.",
        },
        date: { type: 'string', description: 'YYYY-MM-DD (optional).' },
      },
      required: ['project', 'goal'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    run: async (user, args) => {
      const project = await findProject(user, args?.project, 'tasks:edit');
      const { goalId, goalPartId } = resolveGoal(
        project,
        args?.goal,
        args?.goalPart,
      );
      const goal = project.goals!.find((g) => g.id === goalId)!;
      if (goal.parts?.length && !goalPartId)
        throw new ToolError(
          `Say which part of "${goal.title}": ${goal.parts.map((p) => p.label).join(', ')}.`,
        );
      const add = Number.isInteger(args?.add)
        ? (args.add as number)
        : undefined;
      const done = Number.isInteger(args?.done)
        ? (args.done as number)
        : undefined;
      if (add === undefined && done === undefined)
        throw new ToolError('Give add (how much more) or done (the total).');
      const day = asDay(args?.date);
      if (day === undefined) throw new ToolError('Use YYYY-MM-DD for dates.');
      const progress = await updateGoalProgress(project, user.id, {
        goal,
        partId: goalPartId,
        ...(done !== undefined ? { done } : { add }),
        ...(day && { day }),
      });
      return {
        project: project.name,
        goal: goal.title,
        done: progress.done,
        target: progress.target,
        byHand: progress.manual,
        period: `${progress.from} to ${progress.to}`,
        ...(progress.parts && {
          parts: progress.parts.map((p) => `${p.label}: ${p.done}/${p.target}`),
        }),
      };
    },
  },
  {
    name: 'tick_goal',
    title: 'Tick a goal done',
    description:
      'Ticks a goal by hand, with or without a task linked to it. The goal can be named by its id alone (the ID shown on its card on the project page), or by title with project. until marks it done up to that day: every open task linked to it for a day up to then is finished, and a repeating goal\'s days from today to then that have no task yet get one, already done (e.g. "goal x1y2 is done until Nov 14" is until 2026-11-14). day ticks one day of a repeating goal on, or off with done false (its tasks open again).',
    inputSchema: {
      type: 'object',
      properties: {
        goal: {
          type: 'string',
          description: 'Goal id (enough on its own) or title.',
        },
        project: {
          type: 'string',
          description: 'Project id or exact name; needed with a goal title.',
        },
        until: {
          type: 'string',
          description: 'YYYY-MM-DD: done up to and including this day.',
        },
        day: {
          type: 'string',
          description: 'YYYY-MM-DD: tick just this day, instead of until.',
        },
        done: {
          type: 'boolean',
          description: 'With day: false ticks it off. Default true.',
        },
      },
      required: ['goal'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    run: async (user, args) => {
      const ref = typeof args?.goal === 'string' ? args.goal.trim() : '';
      if (!ref)
        throw new ToolError('Give the goal id, or its title and project.');
      let projectRef: unknown = args?.project;
      if (!projectRef) {
        const owner: Project | null = await db.project.findFirst({
          where: { 'goals.id': ref },
        });
        if (!owner)
          throw new ToolError(
            `No goal with id "${ref}". Give its project too, or copy the id from the goal's card.`,
          );
        projectRef = owner.id;
      }
      const project = await findProject(user, projectRef, 'tasks:edit');
      const { goalId } = resolveGoal(project, ref);
      const goal = project.goals!.find((g) => g.id === goalId)!;
      const until = asDay(args?.until);
      const day = asDay(args?.day);
      if (until === undefined || day === undefined)
        throw new ToolError('Use YYYY-MM-DD for dates.');
      if (until) {
        const done = await completeGoalUntil(project, goal, until, user.id);
        return {
          project: project.name,
          goal: goal.title,
          doneUntil: until,
          tasksFinished: done.finished,
          tasksMadeDone: done.made,
          days: done.days,
        };
      }
      if (!day) throw new ToolError('Give until (done up to a day) or day.');
      if (goal.kind === 'target')
        throw new ToolError(
          'A target goal has no days to tick; use update_goal_progress, or until to finish its linked tasks.',
        );
      const done = args?.done !== false;
      const result = await tickGoalDay(project, goal, day, done, user.id);
      return { project: project.name, goal: goal.title, day, done, ...result };
    },
  },
  {
    name: 'update_task',
    title: 'Change a task',
    description:
      'Changes a task: title, details, status, the people on it (a task can be shared; everyone on it gets its points when it is done), the day it is scheduled for (forDate, which decides the goal period it counts in), due date, or the goal it counts towards. Only mark DONE when the work is finished.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string' },
        title: { type: 'string' },
        description: { type: 'string' },
        status: { type: 'string', enum: TASK_STATUSES },
        assignees: {
          type: 'array',
          items: { type: 'string' },
          description: 'Everyone on the task: "me", names or emails.',
        },
        forDate: { type: 'string', description: 'YYYY-MM-DD, or "" to clear.' },
        dueDate: { type: 'string', description: 'YYYY-MM-DD, or "" to clear.' },
        goal: {
          type: 'string',
          description: 'Goal id or title, or "" to unlink.',
        },
        goalPart: { type: 'string', description: 'Part label of the goal.' },
        major: { type: 'boolean' },
      },
      required: ['taskId'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    run: async (user, args) => {
      const task = await findTask(user, args?.taskId, 'tasks:edit');
      const project: Project | null = await db.project.findFirst({
        where: { id: task.projectId },
      });
      const data: Record<string, unknown> = {};
      if (args?.title !== undefined) {
        const title = text(args.title, 200);
        if (!title) throw new ToolError('A task needs a title.');
        data.title = title;
      }
      if (typeof args?.description === 'string')
        data.description = text(args.description, 4000) || null;
      if (args?.status !== undefined) {
        if (!TASK_STATUSES.includes(args.status))
          throw new ToolError('Unknown status.');
        await assertOpenForBots(task, args.status);
        Object.assign(data, statusChange(task, args.status, user.id));
      }
      if (args?.assignees !== undefined)
        data.assigneeIds = await resolvePeople(
          user,
          task.companyId,
          args.assignees,
        );
      for (const key of ['forDate', 'dueDate'] as const)
        if (args?.[key] !== undefined) {
          const day = asDay(args[key]);
          if (day === undefined)
            throw new ToolError('Use YYYY-MM-DD for dates.');
          data[key] = day;
        }
      if (args?.goal !== undefined && project)
        Object.assign(data, resolveGoal(project, args.goal, args.goalPart), {
          goalChecked: true,
        });
      if (args?.major !== undefined)
        data.size = args.major ? TASK_SIZE.MAJOR : TASK_SIZE.MINOR;
      if (!Object.keys(data).length) throw new ToolError('Say what to change.');
      const updated = await fitGoal(
        await db.task.update({
          where: { id: task.id },
          data: { ...data, updatedAt: new Date().toISOString() },
        }),
      );
      await syncTaskPoints(updated);
      await noteStatusChange(task, updated, user.id, 'claude');
      if (data.assigneeIds) await notifyNewAssignees(task, updated, user);
      return { task: await describeTask(updated, project) };
    },
  },
  {
    name: 'assign_task',
    title: 'Give a task to a teammate',
    description:
      "Gives a task to someone in its company, as the worklog page's Assign to does. By default it is shifted: they become its owner and only assignee, so it leaves the person's day and lands on theirs. With keep, they are added and the person stays on it too. A note (what to add or do, links) goes into the task's info. The teammate gets a portal notification and a push. Personal tasks and tasks in no project cannot be given away. Use update_task's assignees only to set the full list of people without a hand-over.",
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string' },
        to: {
          type: 'string',
          description: 'The teammate: their name, first name or email.',
        },
        note: {
          type: 'string',
          description: 'What they should know or add; goes into its info.',
        },
        keep: {
          type: 'boolean',
          description: 'Keep the person on it too (default false: shift it).',
        },
      },
      required: ['taskId', 'to'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    run: async (user, args) => {
      const task = await findTask(user, args?.taskId, 'tasks:edit');
      if (typeof args?.to !== 'string' || !args.to.trim())
        throw new ToolError('Say who to give it to (name or email).');
      const [userId] =
        (await resolvePeople(user, task.companyId, [args.to])) ?? [];
      if (!userId)
        throw new ToolError(`Nobody in its company is "${args.to}".`);
      if (userId === user.id)
        throw new ToolError('That is the person themselves; name a teammate.');
      try {
        const updated = await assignTask(task, user, {
          userId,
          note: typeof args?.note === 'string' ? args.note : '',
          keep: args?.keep === true,
          via: 'claude',
        });
        const project: Project | null = await db.project.findFirst({
          where: { id: updated.projectId },
        });
        return {
          shifted: args?.keep !== true,
          notified: true,
          task: await describeTask(updated, project),
        };
      } catch (e) {
        if (e instanceof AssignError) throw new ToolError(e.message);
        throw e;
      }
    },
  },
];

/** Goals with how the last few periods went, for get_context. */
export const goalSummary = (
  g: ProjectGoal,
  history: {
    met: boolean | null;
    done: number;
    target: number;
    from: string;
  }[],
) => {
  const current = history[history.length - 1];
  return {
    ...goalView(g),
    done: current?.done ?? 0,
    since: g.since ?? null,
    lastPeriods: history
      .slice(0, -1)
      .map(
        (h) => `${h.from}: ${h.met ? 'met' : 'missed'} (${h.done}/${h.target})`,
      ),
  };
};

/* ------------------------------ log_work tasks ----------------------------- */

export type PointTask = {
  text: string;
  status: string;
  project?: string;
  task?: string;
  goal?: string;
  goalPart?: string;
  forDate?: string;
  completeTask?: boolean;
  /** The person did this step themselves. */
  byPerson?: boolean;
};

const STATUS_FOR_POINT: Record<string, TASK_STATUS> = {
  doing: TASK_STATUS.IN_PROGRESS,
  done: TASK_STATUS.DONE,
  waiting: TASK_STATUS.IN_PROGRESS,
  blocked: TASK_STATUS.TODO,
  not_done: TASK_STATUS.TODO,
};

/**
 * The task a logged point belongs to. A task named by id or title is used
 * when the project has it; otherwise, with a project named, the task is
 * created (titled by the point when only a goal was given). A done point
 * finishes its task when `completeTask` is set, and always finishes a task
 * it just created. A title matching one of the project's scheduled tasks
 * finishes that schedule's run for `forDate`, a day the text names, or `day`.
 */
export async function taskForPoint(
  user: SessionUser,
  point: PointTask,
  day: string = toDay(),
) {
  if (!point.task && !point.goal) return null;
  if (!point.project) {
    if (!point.task) throw new ToolError('Name the project the goal is in.');
    const task: Task | null = await db.task.findFirst({
      where: { id: point.task.trim() },
    });
    if (!task) return null; // left for the linker to match by words
    const allowed = await companiesWith(user, 'tasks:read');
    if (!allowed.has(task.companyId)) return null;
    const project: Project | null = await db.project.findFirst({
      where: { id: task.projectId },
    });
    // Only projects they are on the team of; the linker skips the rest too.
    if (!project || !isOnTeam(project, user.id)) return null;
    return { task, created: false, project };
  }
  const project = await findProject(user, point.project, 'tasks:read');
  if (!isOnTeam(project, user.id))
    throw new ToolError(
      `You are not on the ${project.name} team, so work cannot be logged to it. A lead can add you in the project's settings.`,
    );
  const title = point.task?.trim() || point.text;
  // Work on a scheduled task counts for one of its runs, not a new task.
  const schedule = matchSchedule(
    title,
    await db.taskSchedule.findMany({
      where: { projectId: project.id, active: true },
    }),
    project.id,
  );
  if (schedule) {
    // Not done yet: the line is linked by words, to an open run if any.
    if (point.status !== 'done') return null;
    const when = point.forDate ?? dayMentioned(point.text, day);
    const run = await completeScheduleRun(
      schedule,
      when ?? day,
      !!when,
      user.id,
    );
    return run ? { task: run, created: false, completed: true, project } : null;
  }
  const tasks: Task[] = await db.task.findMany({
    where: {
      projectId: project.id,
      status: { notIn: [TASK_STATUS.ARCHIVED, TASK_STATUS.IGNORED] },
    },
    orderBy: { updatedAt: 'desc' },
    take: 500,
  });
  const forDay = point.forDate ?? day;
  const found =
    tasks.find((t) => t.id === title) ??
    // An open task first, so a repeated title picks up the current one:
    // the one for the day, not whichever changed last.
    pickForDay(
      tasks.filter(
        (t) => same(t.title, title) && t.status !== TASK_STATUS.DONE,
      ),
      forDay,
    ) ??
    tasks.find(
      (t) =>
        same(t.title, title) &&
        stillNamedByWords(t) &&
        (!t.goalId || !t.forDate || t.forDate === forDay),
    );
  // Closed: left as it is. log_work puts the work on a task that follows it.
  if (found && isLocked(found)) return { task: found, created: false, project };
  if (found) {
    // The goal the point names wins over the one picked for the task.
    if (point.goal) {
      const link = resolveGoal(project, point.goal, point.goalPart);
      if (
        link.goalId !== found.goalId ||
        link.goalPartId !== (found.goalPartId ?? null)
      )
        Object.assign(
          found,
          await db.task.update({
            where: { id: found.id },
            data: {
              ...link,
              goalChecked: true,
              updatedAt: new Date().toISOString(),
            },
          }),
        );
    }
    if (
      point.completeTask &&
      point.status === 'done' &&
      found.status !== TASK_STATUS.DONE
    ) {
      const done = await fitGoal(
        await db.task.update({
          where: { id: found.id },
          data: {
            ...statusChange(found, TASK_STATUS.DONE, user.id),
            updatedAt: new Date().toISOString(),
          },
        }),
      );
      await syncTaskPoints(done);
      return { task: done, created: false, completed: true, project };
    }
    return { task: found, created: false, project };
  }
  const task = await createTask(user, project, {
    title,
    status: STATUS_FOR_POINT[point.status] ?? TASK_STATUS.TODO,
    forDate: point.forDate,
    goal: point.goal,
    goalPart: point.goalPart,
  });
  return { task, created: true, project };
}
