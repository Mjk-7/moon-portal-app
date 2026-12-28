import {
  isLocked,
  isMine,
  moveTask,
  settleFromPoints,
} from '@/lib/daywork/server';
import { db } from '@/lib/mongodb/db-client';
import { isPrivateTask } from '@/lib/workspace/personalSpace';
import { fail, ok, requireUser } from '@/lib/workspace/server';
import type { Task, WorkPoint } from '@/models/workspace';

export const dynamic = 'force-dynamic';

type Params = { params: { pointId: string } };

/**
 * Moves one of the caller's work points under another of their tasks:
 * `{taskId}`. A task a bot made just for it, with nothing else logged on
 * it, is archived. `{text}` alone rewrites the note's words instead (the
 * task dialog), while its task is still open.
 */
export async function PATCH(request: Request, { params }: Params) {
  const { response, user } = await requireUser();
  if (response || !user)
    return response ?? fail(401, 'Authentication required.');
  const point: WorkPoint | null = await db.workPoint.findFirst({
    where: { id: params.pointId },
  });
  if (!point || point.userId !== user.id)
    return fail(404, 'Work point not found.');
  const body = await request.json().catch(() => ({}));
  if (typeof body.text === 'string' && typeof body.taskId !== 'string') {
    const text = body.text.trim().slice(0, 2000);
    const task: Task | null = await db.task.findFirst({
      where: { id: point.taskId },
    });
    if (!task) return fail(404, 'Task not found.');
    if (isLocked(task))
      return fail(409, 'This task is closed. Open it again to change it.');
    if (!text && !point.status)
      return fail(400, 'Write something, or delete the note.');
    const updated: WorkPoint = await db.workPoint.update({
      where: { id: point.id },
      data: { text, updatedAt: new Date().toISOString() },
    });
    return ok({ point: updated });
  }
  const [from, to]: (Task | null)[] = await Promise.all([
    db.task.findFirst({ where: { id: point.taskId } }),
    typeof body.taskId === 'string'
      ? db.task.findFirst({ where: { id: body.taskId } })
      : null,
  ]);
  if (!to || !isMine(to, user.id)) return fail(404, 'Task not found.');
  if (to.id === point.taskId) return ok({ point });

  const moved: WorkPoint = await db.workPoint.update({
    where: { id: point.id },
    data: {
      taskId: to.id,
      isPrivate: await isPrivateTask(to),
      updatedAt: new Date().toISOString(),
    },
  });
  // A status it carried now speaks for its new task; the point itself
  // says so, so no second point is logged. A closed task stays closed:
  // only changing its status opens it again.
  if (point.status && !isLocked(to))
    await moveTask(to, point.status, {
      userId: user.id,
      by: point.by,
      date: point.date,
      log: false,
    });
  if (from && point.status) await settleFromPoints(from, point);
  if (
    from &&
    from.madeBy &&
    from.madeBy !== 'person' &&
    !isLocked(from) &&
    !(await db.workPoint.count({ where: { taskId: from.id } }))
  )
    await moveTask(from, 'archived', {
      userId: user.id,
      note: `Its work moved to "${to.title}"`,
      date: point.date,
    });
  return ok({ point: moved });
}

/**
 * Deletes one of the caller's work points, e.g. one logged on the wrong
 * task or twice. Its task goes back to the status its other points give it.
 */
export async function DELETE(_request: Request, { params }: Params) {
  const { response, user } = await requireUser();
  if (response || !user)
    return response ?? fail(401, 'Authentication required.');
  const point: WorkPoint | null = await db.workPoint.findFirst({
    where: { id: params.pointId },
  });
  if (!point || point.userId !== user.id)
    return fail(404, 'Work point not found.');
  await db.workPoint.deleteMany({ where: { id: point.id } });
  const task: Task | null = await db.task.findFirst({
    where: { id: point.taskId },
  });
  const settled = task ? await settleFromPoints(task, point) : null;
  return ok({ point, task: settled });
}
