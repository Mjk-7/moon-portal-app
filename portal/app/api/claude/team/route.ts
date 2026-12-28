import { loadTeamUsage, USAGE_PERMISSION } from '@/lib/claude/usage/view';
import { fail, ok, requireCompanyPermission } from '@/lib/workspace/server';

export const dynamic = 'force-dynamic';

/**
 * Everyone in a company with their Claude usage for one week
 * (?companyId=...&week=YYYY-MM-DD), for Admin > Claude usage. Needs the
 * Claude usage permission in that company.
 */
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const companyId = query.get('companyId');
  const { response, user } = await requireCompanyPermission(
    companyId,
    USAGE_PERMISSION,
  );
  if (response || !user || !companyId)
    return response ?? fail(401, 'Authentication required.');
  return ok(await loadTeamUsage(user, companyId, query.get('week')), {
    headers: { 'Cache-Control': 'no-store' },
  });
}
