import { parseBank, parseUpi, saveBank } from '@/lib/payments/bank';
import { myPayView } from '@/lib/payments/me';
import { paymentFailure } from '@/lib/payments/server';
import { getSessionUser } from '@/lib/permissions/server';
import { fail, ok } from '@/lib/workspace/server';

export const dynamic = 'force-dynamic';

/**
 * Saves the signed-in person's own bank details: `{ pan, accountName,
 * accountNumber, ifsc, bankName, upi }` (blank clears one). Answers with My
 * pay, or `errors` by field.
 */
export async function PUT(request: Request) {
  const user = await getSessionUser();
  if (!user) return fail(401, 'Authentication required.');
  const body = await request.json().catch(() => ({}));
  const { bank, errors } = parseBank(body);
  if (Object.keys(errors).length)
    return Response.json(
      { status: 'fail', error: Object.values(errors)[0], errors },
      { status: 400 },
    );
  try {
    await saveBank(user.id, bank, user, 'My pay');
    return ok(await myPayView(user.id));
  } catch (e) {
    const { status, error } = paymentFailure(e);
    return fail(status, error);
  }
}

/**
 * Saves only the signed-in person's UPI ID: `{ upi }` (blank takes it
 * away). Their bank account and PAN stay as they were. Answers with My pay.
 */
export async function PATCH(request: Request) {
  const user = await getSessionUser();
  if (!user) return fail(401, 'Authentication required.');
  const body = await request.json().catch(() => ({}));
  try {
    const { bank, error } = await parseUpi(user.id, body?.upi);
    if (error)
      return Response.json(
        { status: 'fail', error, errors: { upi: error } },
        { status: 400 },
      );
    await saveBank(user.id, bank, user, body?.from === 'app' ? 'app' : 'Home');
    return ok(await myPayView(user.id));
  } catch (e) {
    const { status, error } = paymentFailure(e);
    return fail(status, error);
  }
}
