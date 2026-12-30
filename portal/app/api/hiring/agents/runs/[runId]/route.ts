import { cancelRun, loadAgents } from '@/lib/hiring/agents/server';
import { db } from '@/lib/mongodb/db-client';
import { fail, ok, requireCompanyPermission } from '@/lib/workspace/server';
import type { HiringAgentRun } from '@/models/hiring';

export const dynamic = 'force-dynamic';

/** Stops one of the person's own runs. What it found so far is kept. */
export async function DELETE(
  _request: Request,
  { params }: { params: { runId: string } },
) {
  const run: HiringAgentRun | null = await db.hiringAgentRun.findFirst({
    where: { id: params.runId },
  });
  const { response, user } = await requireCompanyPermission(
    run?.companyId ?? null,
    'hiring:edit',
  );
  if (user && (!run || run.ownerId !== user.id))
    return fail(404, 'Run not found.');
  if (response || !user || !run)
    return response ?? fail(401, 'Authentication required.');
  await cancelRun(run);
  return ok(
    await loadAgents({ companyId: run.companyId, ownerId: user.id }, run.id),
  );
}
