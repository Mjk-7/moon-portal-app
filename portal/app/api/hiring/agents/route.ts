import type { NextRequest } from 'next/server';

import { isAgentKey } from '@/lib/hiring/agents';
import {
  AgentError,
  leadsRole,
  loadAgents,
  requestRun,
  saveSchedule,
} from '@/lib/hiring/agents/server';
import { fail, ok, requireCompanyPermission } from '@/lib/workspace/server';

export const dynamic = 'force-dynamic';

const notALead = () =>
  fail(403, 'Agents are for people who lead a role in this company.');

/** The hiring lead's own agents (`?companyId=`, `&runId=` for an earlier run). */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const companyId = params.get('companyId');
  const { response, user } = await requireCompanyPermission(
    companyId,
    'hiring:read',
  );
  if (response || !user || !companyId)
    return response ?? fail(401, 'Authentication required.');
  const owner = { companyId, ownerId: user.id };
  if (!(await leadsRole(owner))) return notALead();
  return ok(await loadAgents(owner, params.get('runId')));
}

/** The shared part of both writes: who, which company and which agent. */
async function change(
  request: Request,
  apply: (
    owner: { companyId: string; ownerId: string },
    agent: Parameters<typeof requestRun>[1],
    body: Record<string, unknown>,
  ) => Promise<unknown>,
) {
  const body = await request.json().catch(() => ({}));
  const companyId = typeof body.companyId === 'string' ? body.companyId : null;
  const { response, user } = await requireCompanyPermission(
    companyId,
    'hiring:edit',
  );
  if (response || !user || !companyId)
    return response ?? fail(401, 'Authentication required.');
  if (!isAgentKey(body.agent)) return fail(400, 'Unknown agent.');
  const owner = { companyId, ownerId: user.id };
  if (!(await leadsRole(owner))) return notALead();
  try {
    await apply(owner, body.agent, body);
    return ok(await loadAgents(owner, null));
  } catch (err) {
    if (err instanceof AgentError) return fail(err.status, err.message);
    throw err;
  }
}

/** Queues a run: `{ companyId, agent, openingIds, limit }` (null for all). */
export const POST = (request: Request) => change(request, requestRun);

/** Saves when an agent runs by itself: `{ companyId, agent, schedule }`. */
export const PATCH = (request: Request) =>
  change(request, (owner, agent, body) =>
    saveSchedule(owner, agent, body.schedule),
  );
