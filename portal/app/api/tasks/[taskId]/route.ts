import { notifyNewAssignees } from '@/lib/daywork/assign';
import {
  CLOSED_STATUSES,
  deleteTask,
  isMine,
  noteStatusChange,
  workerOf,
} from '@/lib/daywork/server';
import { db } from '@/lib/mongodb/db-client';
import { syncTaskPoints } from '@/lib/progress/server';
import { taskView } from '@/lib/tasks/taskView';
import { fitGoal } from '@/lib/workspace/goalFit';
import { attachToRun, releaseRun } from '@/lib/workspace/goalRuns';
import { isPersonalCompany } from '@/lib/workspace/personalSpace';
import {
  asDay,
  asStringArray,
  fail,
  goalLink,
  nowIso,
  ok,
  pick,
  requireProjectPermission,
  requireUser,
} from '@/lib/workspace/server';
import type { Task } from '@/models/workspace';
import { TASK_SIZE, TASK_STATUS } from '@/models/workspace';

export const dynamic = 'force-dynamic';

type Params = { params: { taskId: string } };

const EDITABLE = [
  'title',
  'description',
  'size',
  'status',
  'assigneeIds',
  'dueDate',
  'forDate',
  'goalId',
  'goalPartId',
] as const;

async function guard(taskId: string, permission: string) {
  const task: Task | null = await db.task.findFirst({ where: { id: taskId } });
  if (!task) return { response: fail(404, 'Task not found.'), task: null };
  // A task in no project is its owner's alone.
  if (!task.projectId) {
    const { response, user } = await requireUser();
    if (response || !user) return { response, task, user };
    if (!isMine(task, user.id))
      return { response: fail(404, 'Task not found.'), task: null, user };
    return { response: null, task, user };
  }
  // Their own task its person can always change (the task dialog).
  if (permission === 'tasks:edit') {
    const { response, user } = await requireUser();
    if (response || !user) return { response, task, user };
    if (isMine(task, user.id)) return { response: null, task, user };
  }
  // The project's lead and team can change its tasks too.
  const { response, user } = await requireProjectPermission(
    task.projectId,
    permission,
  );
  return { response, task, user };
}

/**
 * The task with its whole history and notes, for the task dialog. A
 * teammate's task opens read only (lib/tasks/taskView.ts).
 */
export async function GET(_request: Request, { params }: Params) {
  const { response, user } = await requireUser();
  if (response || !user)
    return response ?? fail(401, 'Authentication required.');
  return taskView(params.taskId, user.id);
}

export async function PATCH(request: Request, { params }: Params) {
  const { response, task, user } = await guard(params.taskId, 'tasks:edit');
  if (response || !task || !user)
    return response ?? fail(401, 'Authentication required.');

  const body = await request.json().catch(() => ({}));
  const data: Record<string, unknown> = pick(body, EDITABLE);

  if ('title' in data) {
    const title = typeof data.title === 'string' ? data.title.trim() : '';
    if (!title) return fail(400, 'Task title is required.');
    data.title = title;
  }
  if (
    'size' in data &&
    !Object.values(TASK_SIZE).includes(data.size as TASK_SIZE)
  ) {
    return fail(400, 'Unknown task size.');
  }
  if ('status' in data) {
    if (!Object.values(TASK_STATUS).includes(data.status as TASK_STATUS)) {
      return fail(400, 'Unknown task status.');
    }
    const nowDone = data.status === TASK_STATUS.DONE;
    if (nowDone && task.status !== TASK_STATUS.DONE) {
      data.completedAt = nowIso();
      // Whoever marks it done did it, unless they say who.
      data.completedByIds = asStringArray(body.completedByIds).length
        ? asStringArray(body.completedByIds)
        : [workerOf(task, user.id)];
    }
    if (!nowDone) {
      data.completedAt = null;
      data.completedByIds = [];
    }
    // A new status clears waiting, blocked or paused: a task marked done
    // here kept "waiting", which showed again once it was opened.
    if (data.status !== task.status) data.flag = null;
    // When it was closed (lib/daywork/server isLocked).
    data.closedAt = CLOSED_STATUSES.includes(data.status as string)
      ? data.status === task.status
        ? (task.closedAt ?? null)
        : nowIso()
      : null;
    // Closed by a person here: no bot can open it again.
    data.closedBy = CLOSED_STATUSES.includes(data.status as string)
      ? data.status === task.status
        ? (task.closedBy ?? null)
        : 'person'
      : null;
  }
  if ('assigneeIds' in data) data.assigneeIds = asStringArray(data.assigneeIds);
  // A PERSONAL task stays its owner's alone.
  if (await isPersonalCompany(task.companyId)) {
    if ('assigneeIds' in data) data.assigneeIds = [user.id];
    if ('completedByIds' in data && asStringArray(data.completedByIds).length)
      data.completedByIds = [user.id];
  }
  if ('dueDate' in data) data.dueDate = data.dueDate || null;
  if ('forDate' in data) {
    const forDate = asDay(data.forDate);
    if (forDate === undefined) return fail(400, 'Use YYYY-MM-DD for the date.');
    data.forDate = forDate;
  }
  if ('goalId' in data || 'goalPartId' in data) {
    const project = await db.project.findFirst({
      where: { id: task.projectId },
    });
    Object.assign(
      data,
      goalLink(project, {
        goalId: 'goalId' in data ? data.goalId : task.goalId,
        goalPartId: 'goalPartId' in data ? data.goalPartId : task.goalPartId,
      }),
    );
    // Set or cleared by hand: it is not picked for the task again.
    data.goalChecked = true;
  }

  const goalChanged =
    ('goalId' in data || 'goalPartId' in data) &&
    ((data.goalId ?? null) !== (task.goalId ?? null) ||
      (data.goalPartId ?? null) !== (task.goalPartId ?? null));
  // A new goal: it leaves the run of the old one first.
  const base = goalChanged ? await releaseRun(task) : task;
  let updated = await fitGoal(
    await db.task.update({
      where: { id: base.id },
      data: { ...data, updatedAt: nowIso() },
    }),
  );
  // Linked by hand: it takes the run it stands for, or the one picked.
  if (goalChanged || asDay(body.runOn))
    updated = await attachToRun(updated, {
      runOn: asDay(body.runOn) || null,
      ahead: true,
    });
  await syncTaskPoints(updated);
  await noteStatusChange(task, updated, user.id);
  // People newly put on it hear about it.
  if ('assigneeIds' in data) await notifyNewAssignees(task, updated, user);
  return ok({ task: updated });
}

export async function DELETE(_request: Request, { params }: Params) {
  const { response, task } = await guard(params.taskId, 'tasks:delete');
  if (response || !task)
    return response ?? fail(401, 'Authentication required.');
  await deleteTask(task);
  return ok({ task });
}
