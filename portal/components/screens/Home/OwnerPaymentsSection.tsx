'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';

import { dueWords, shortDay } from '@/lib/payments/schedule';
import { formatAmount, type PayTodoView } from '@/lib/payments/types';
import { hasPermission } from '@/lib/permissions/matching';
import { cn } from '@/lib/utils';
import { APP_ROUTES } from '@/utils/constants/appInfo';
import { useWorkspace } from '@/utils/hooks/useWorkspace';
import { PortalSdk } from '@/utils/services/PortalSdk';

import { MarkPaidDialog } from '../Admin/Payments/MarkPaidDialog';
import { Icon } from '../Admin/shared/AdminUI';

/*
 * Home, for someone who handles pay (a company owner): the payments that
 * are due and the claims waiting for a decision, where the documents to
 * approve show. Only there while something waits. Pay opens where to send
 * the money, with a UPI code for the amount, and marks it paid.
 */

type Payment = PayTodoView['payments'][number];

/** More than this many and the rest wait in Admin > Payments. */
const SHOWN = 5;

const paymentsLink = (companyId: string, view?: 'claims') =>
  `${APP_ROUTES.admin}?tab=payments${view ? `&view=${view}` : ''}&companyId=${companyId}`;

export const OwnerPaymentsSection = () => {
  const { workCompanies } = useWorkspace();
  const pays = workCompanies.some((c) =>
    hasPermission(c.permissions, 'payments:edit'),
  );
  const [data, setData] = useState<PayTodoView | null>(null);
  const [paying, setPaying] = useState<Payment | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await PortalSdk.getData('/api/payments/todo', null);
      setData(res?.data ?? null);
    } catch {
      // Home works without it; Admin > Payments has the same list.
      setData(null);
    }
  }, []);

  useEffect(() => {
    if (pays) load();
  }, [pays, load]);

  if (!pays || !data || (!data.payments.length && !data.claims.length))
    return null;

  const { payments, claims, today } = data;
  // With more than one company, each company's payments sit under its name.
  const shown = payments.slice(0, SHOWN);
  const several = new Set(payments.map((p) => p.companyId)).size > 1;
  const groups: Array<{ companyId: string; name: string; list: Payment[] }> =
    [];
  for (const p of shown) {
    const group = groups.find((g) => g.companyId === p.companyId);
    if (group) group.list.push(p);
    else
      groups.push({ companyId: p.companyId, name: p.companyName, list: [p] });
  }
  const late = payments.filter((p) => p.dueOn < today).length;
  const total = payments
    .filter((p) => p.currency === 'INR')
    .reduce((sum, p) => sum + p.total, 0);
  const first = (payments[0] ?? claims[0]).companyId;

  return (
    <div className="mb-6">
      <div className="flex items-baseline justify-between px-4">
        <h4 className="text-lg font-bold">Payments to make</h4>
        <Link
          href={paymentsLink(first)}
          className="text-xs font-medium text-neutral-500 hover:text-neutral-900"
        >
          All payments
        </Link>
      </div>
      <div className="m-4 mt-3 overflow-hidden rounded-xl bg-white shadow-md">
        <div className="flex flex-col divide-y divide-neutral-100">
          {groups.map((g) => (
            <div key={g.companyId} className="flex flex-col">
              {several && (
                <p className="px-3 pt-2.5 text-[11px] font-semibold uppercase tracking-wide text-neutral-400">
                  {g.name}
                </p>
              )}
              {g.list.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPaying(p)}
                  className="flex items-center gap-3 p-3 text-left hover:bg-neutral-50"
                >
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-[18px] text-emerald-700">
                    <Icon name="payments" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-neutral-900">
                      {p.name}
                    </span>
                    <span className="line-clamp-2 block text-xs leading-snug text-neutral-500">
                      {p.label}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block text-sm font-semibold tabular-nums text-neutral-900">
                      {formatAmount(p.total, p.currency)}
                    </span>
                    <span
                      className={cn(
                        'block text-xs',
                        p.dueOn < today
                          ? 'font-medium text-rose-600'
                          : 'text-neutral-500',
                      )}
                    >
                      {p.dueOn <= today
                        ? dueWords(p.dueOn, today)
                        : shortDay(p.dueOn)}
                    </span>
                  </span>
                  <span className="inline-flex h-8 shrink-0 items-center rounded-lg bg-neutral-900 px-3 text-xs font-semibold text-white">
                    Pay
                  </span>
                </button>
              ))}
            </div>
          ))}
          {claims.map((c) => (
            <Link
              key={c.companyId}
              href={paymentsLink(c.companyId, 'claims')}
              className="flex items-center gap-3 p-3 hover:bg-neutral-50"
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-[18px] text-amber-700">
                <Icon name="receipt_long" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-neutral-900">
                  {c.count === 1
                    ? '1 claim to decide'
                    : `${c.count} claims to decide`}
                </span>
                <span className="block truncate text-xs text-neutral-500">
                  {c.companyName}
                  {c.amount > 0 ? ` · ${formatAmount(c.amount)}` : ''}
                </span>
              </span>
              <span className="inline-flex h-8 shrink-0 items-center rounded-lg px-3 text-xs font-semibold text-neutral-700 ring-1 ring-neutral-200">
                Review
              </span>
            </Link>
          ))}
        </div>
        {payments.length > 0 && (
          <div className="flex items-center justify-between gap-3 border-t border-neutral-100 bg-neutral-50 px-3 py-2.5 text-xs text-neutral-500">
            <p>
              {formatAmount(total)} in {payments.length}{' '}
              {payments.length === 1 ? 'payment' : 'payments'}
              {late > 0 ? ` · ${late} late` : ''}
            </p>
            {payments.length > SHOWN && (
              <Link
                href={paymentsLink(first)}
                className="font-medium text-neutral-700 hover:text-neutral-950"
              >
                {payments.length - SHOWN} more
              </Link>
            )}
          </div>
        )}
      </div>

      {paying && (
        <MarkPaidDialog
          light
          companyId={paying.companyId}
          target={{
            kind: 'one',
            payment: paying,
            method: paying.method,
            bank: paying.bank,
          }}
          today={today}
          onClose={() => setPaying(null)}
          onDone={() => {
            setPaying(null);
            load();
          }}
        />
      )}
    </div>
  );
};
