import type { Metadata } from 'next';
import { Suspense } from 'react';

import { Bottombar } from '@/components/global/Bottombar';
import { PageAccess } from '@/components/global/PageAccess';
import { PaymentHistoryPage } from '@/components/screens/Payments/PaymentHistoryPage';

export const metadata: Metadata = { title: 'Payment history - Portal' };

export default function PaymentHistory() {
  return (
    <PageAccess isAuthRequired={true}>
      <Suspense>
        <PaymentHistoryPage />
      </Suspense>
      <Bottombar visible={true} />
    </PageAccess>
  );
}
