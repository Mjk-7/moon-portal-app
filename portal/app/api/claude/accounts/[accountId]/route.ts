import { PERSONAL_SPONSOR } from '@/lib/claude/usage/types';
import { setSponsor } from '@/lib/claude/usage/view';
import { getSessionUser } from '@/lib/permissions/server';
import { fail, ok } from '@/lib/workspace/server';

export const dynamic = 'force-dynamic';

type Params = { params: { accountId: string } };

/**
 * The person says who pays for one of their own Claude accounts:
 * `{ sponsor }` is one of their companies' ids, "personal", or null for
 * "not said". A personal account's numbers are hidden from everyone else.
 */
export async function PATCH(request: Request, { params }: Params) {
  const user = await getSessionUser();
  if (!user) return fail(401, 'Authentication required.');
  const body = await request.json().catch(() => null);
  const sponsor =
    typeof body?.sponsor === 'string' && body.sponsor ? body.sponsor : null;
  const saved = await setSponsor(user, params.accountId, sponsor);
  if (!saved)
    return fail(
      sponsor && sponsor !== PERSONAL_SPONSOR ? 400 : 404,
      sponsor && sponsor !== PERSONAL_SPONSOR
        ? 'Pick one of your companies, or Myself.'
        : 'Claude account not found.',
    );
  return ok({ sponsor });
}
