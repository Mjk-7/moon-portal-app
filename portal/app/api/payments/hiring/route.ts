import {
  paymentFailure,
  paymentsView,
  requirePayments,
  saveHiring,
} from '@/lib/payments/server';
import { fail, ok } from '@/lib/workspace/server';

export const dynamic = 'force-dynamic';

/**
 * Picks the company someone was hired through: `{ companyId, userId,
 * hiringCompanyId }`. Answers with the whole Payments view of `companyId`,
 * since who it pays follows from it.
 */
export async function PUT(request: Request) {
  const body = await request.json().catch(() => ({}));
  const companyId = typeof body?.companyId === 'string' ? body.companyId : '';
  try {
    const { response, actor } = await requirePayments(
      companyId,
      'payments:edit',
    );
    if (response) return response;
    await saveHiring(actor, companyId, body);
    return ok(await paymentsView(actor, companyId));
  } catch (e) {
    const { status, error } = paymentFailure(e);
    return fail(status, error);
  }
}
