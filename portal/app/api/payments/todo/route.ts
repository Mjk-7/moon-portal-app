import { paymentFailure } from '@/lib/payments/server';
import { payTodoView } from '@/lib/payments/todo';
import { getSessionUser } from '@/lib/permissions/server';
import { fail, ok } from '@/lib/workspace/server';

export const dynamic = 'force-dynamic';

/**
 * What the signed-in person has to pay or decide, across the companies they
 * handle pay in. Empty for everyone else.
 */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return fail(401, 'Authentication required.');
  try {
    return ok(await payTodoView(user));
  } catch (e) {
    const { status, error } = paymentFailure(e);
    return fail(status, error);
  }
}
