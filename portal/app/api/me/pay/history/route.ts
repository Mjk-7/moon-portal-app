import { myPayHistory } from '@/lib/payments/me';
import { paymentFailure } from '@/lib/payments/server';
import { getSessionUser } from '@/lib/permissions/server';
import { fail, ok } from '@/lib/workspace/server';

export const dynamic = 'force-dynamic';

/**
 * Every payment made to the signed-in person, with their claims (Payment
 * history). A paid one's payslip is at /api/payments/<id>/slip.
 */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return fail(401, 'Authentication required.');
  try {
    return ok(await myPayHistory(user.id));
  } catch (e) {
    const { status, error } = paymentFailure(e);
    return fail(status, error);
  }
}
