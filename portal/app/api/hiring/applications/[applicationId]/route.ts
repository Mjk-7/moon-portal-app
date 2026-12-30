import { finalStepOf, isFinalStep } from '@/lib/hiring/finalReview';
import { notesEvent, tagsEvent } from '@/lib/hiring/history';
import { sanitizeTags } from '@/lib/hiring/pool';
import {
  extendTaskDeadline,
  isStage,
  moveApplication,
  moveFinalStep,
  requireApplicationPermission,
} from '@/lib/hiring/server';
import { db } from '@/lib/mongodb/db-client';
import { fail, nowIso, ok } from '@/lib/workspace/server';
import type { JobOpening } from '@/models/hiring';

export const dynamic = 'force-dynamic';

type Params = { params: { applicationId: string } };

const MAX_NOTES = 10000;

export async function GET(_request: Request, { params }: Params) {
  const { response, application } = await requireApplicationPermission(
    params.applicationId,
    'hiring:read',
  );
  if (response || !application)
    return response ?? fail(401, 'Authentication required.');
  return ok({ application });
}

/**
 * Changes the stage, HR's notes or the talent pool tags, or gives the
 * candidate more time for their task:
 * `finalStep` is their section of Final review, once they're in it:
 * `{ stage?, finalStep?, notes?, tags?, extendTask?: { dueAt? | days? } }`.
 */
export async function PATCH(request: Request, { params }: Params) {
  const { response, application, user } = await requireApplicationPermission(
    params.applicationId,
    'hiring:edit',
  );
  if (response || !application || !user)
    return response ?? fail(401, 'Authentication required.');

  const body = await request.json().catch(() => ({}));
  if ('stage' in body && !isStage(body.stage))
    return fail(400, 'Unknown stage.');
  if ('finalStep' in body) {
    if (!isFinalStep(body.finalStep))
      return fail(400, 'Unknown section of Final review.');
    const stage = isStage(body.stage) ? body.stage : application.stage;
    if (!finalStepOf({ stage }))
      return fail(400, 'Move them to Final review first.');
  }

  let updated = application;
  if ('notes' in body) {
    const notes =
      typeof body.notes === 'string' ? body.notes.slice(0, MAX_NOTES) : '';
    const event = notesEvent(application.notes, notes, { userId: user.id });
    updated = await db.jobApplication.update({
      where: { id: application.id },
      data: {
        notes: notes || null,
        updatedAt: nowIso(),
        ...(event && { history: { push: event } }),
      },
    });
  }
  if ('tags' in body) {
    const tags = sanitizeTags(body.tags);
    const event = tagsEvent(application.tags ?? [], tags, { userId: user.id });
    updated = await db.jobApplication.update({
      where: { id: application.id },
      data: {
        tags,
        updatedAt: nowIso(),
        ...(event && { history: { push: event } }),
      },
    });
  }
  if (body.extendTask && typeof body.extendTask === 'object') {
    const opening: JobOpening | null = await db.jobOpening.findFirst({
      where: { id: application.openingId },
    });
    const extended = await extendTaskDeadline(
      updated,
      opening ?? { task: null },
      body.extendTask,
      user.id,
    );
    if (extended.error || !extended.application)
      return fail(400, extended.error ?? 'Could not extend the task.');
    updated = extended.application;
  }
  if (isStage(body.stage))
    updated = await moveApplication(updated, body.stage, user.id);
  if (isFinalStep(body.finalStep))
    updated = await moveFinalStep(updated, body.finalStep, user.id);

  return ok({ application: updated });
}
