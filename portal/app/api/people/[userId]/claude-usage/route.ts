import { loadPersonUsage } from '@/lib/claude/usage/view';
import { getSessionUser } from '@/lib/permissions/server';
import { fail, ok } from '@/lib/workspace/server';

export const dynamic = 'force-dynamic';

type Params = { params: { userId: string } };

/**
 * A person's Claude usage for one week (?week=YYYY-MM-DD, any day of it):
 * each Claude account with its limit bars, days, models and worth. Their own
 * to the person; to others only with the Claude usage permission in a
 * company they share. Anyone else gets `allowed: false`, so the page simply
 * shows no Claude tab.
 */
export async function GET(request: Request, { params }: Params) {
  const user = await getSessionUser();
  if (!user) return fail(401, 'Authentication required.');
  const week = new URL(request.url).searchParams.get('week');
  const usage = await loadPersonUsage(user, params.userId, week);
  return ok(usage ?? { allowed: false }, {
    headers: { 'Cache-Control': 'no-store' },
  });
}
