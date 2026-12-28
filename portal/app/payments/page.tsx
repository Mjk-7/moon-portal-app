import { redirect } from 'next/navigation';

import { APP_ROUTES } from '@/utils/constants/appInfo';

/** A person's own payments start at their payment history. */
export default function Payments() {
  redirect(APP_ROUTES.paymentHistory);
}
