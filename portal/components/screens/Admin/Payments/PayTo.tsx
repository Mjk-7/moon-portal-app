'use client';

import { QRCodeSVG } from 'qrcode.react';

import { type BankView, formatAmount, upiPayUrl } from '@/lib/payments/types';
import { cn } from '@/lib/utils';

import { CopyButton } from '../shared/AdminUI';

/**
 * Where to send the money: their own bank details, each easy to copy. With a
 * UPI ID and what is being paid (`pay`), also a QR code that any UPI app
 * scans, with who to pay and the exact amount already filled in.
 */
export const PayTo = ({
  bank,
  pay,
}: {
  bank: BankView | null;
  pay?: { name: string; amount: number; currency: string; note: string };
}) => {
  const rows: Array<[string, string]> = [];
  if (bank?.accountNumber) {
    if (bank.accountName) rows.push(['Name', bank.accountName]);
    rows.push(['Account', bank.accountNumber]);
    if (bank.ifsc) rows.push(['IFSC', bank.ifsc]);
  }
  if (bank?.upi) rows.push(['UPI', bank.upi]);
  if (!rows.length)
    return (
      <p className="rounded-xl border border-white/[0.07] px-4 py-3 text-xs text-neutral-500 auto-light:border-black/[0.088]">
        No bank details yet. They can add them on their page, under Pay.
      </p>
    );
  const link = pay
    ? upiPayUrl({
        upi: bank?.upi,
        name: bank?.accountName || pay.name,
        amount: pay.amount,
        currency: pay.currency,
        note: pay.note,
      })
    : null;
  const line =
    'border-b border-white/[0.05] auto-light:border-black/[0.07] last:border-b-0';
  return (
    <div className="overflow-hidden rounded-xl border border-white/[0.07] auto-light:border-black/[0.088]">
      <p
        className={cn(
          line,
          'px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-neutral-500',
        )}
      >
        Pay to{bank?.bankName ? ` · ${bank.bankName}` : ''}
      </p>
      {link && pay && (
        <div className={cn(line, 'flex items-center gap-4 px-4 py-3')}>
          {/* Always black on white, with a margin: the way scanners read it. */}
          <span className="shrink-0 rounded-lg bg-white p-2 ring-1 ring-black/10">
            <QRCodeSVG
              value={link}
              size={124}
              level="M"
              bgColor="#ffffff"
              fgColor="#000000"
              title={`UPI code to pay ${bank?.upi}`}
            />
          </span>
          <div className="min-w-0 text-sm">
            <p className="font-semibold text-neutral-100 auto-light:text-neutral-900">
              Scan with any UPI app
            </p>
            <p className="mt-0.5 text-xs text-neutral-400 auto-light:text-neutral-600">
              {formatAmount(pay.amount, pay.currency)} to{' '}
              <span className="font-mono">{bank?.upi}</span> is filled in. Pay
              there, then mark it paid here.
            </p>
            {/* On a phone the same link opens the UPI app itself. */}
            <a
              href={link}
              className="mt-2 inline-flex h-8 items-center gap-1 rounded-lg bg-white px-3 text-xs font-semibold text-neutral-950 auto-light:bg-neutral-900 auto-light:text-white sm:hidden"
            >
              Open a UPI app
            </a>
          </div>
        </div>
      )}
      {rows.map(([label, value]) => (
        <div
          key={label}
          className={cn(
            line,
            'flex items-center justify-between gap-3 px-4 py-2 text-sm',
          )}
        >
          <span className="text-neutral-500">{label}</span>
          <span className="flex min-w-0 items-center gap-2">
            <span
              className={cn(
                'truncate text-neutral-100 auto-light:text-neutral-900',
                label !== 'Name' && 'font-mono',
              )}
            >
              {value}
            </span>
            {label !== 'Name' && <CopyButton value={value} />}
          </span>
        </div>
      ))}
    </div>
  );
};
