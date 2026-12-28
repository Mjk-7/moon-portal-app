'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast, Toaster } from 'sonner';

import { ThemeToggle } from '@/components/global/ThemeToggle';
import { fyLabel, fyStart } from '@/lib/budget/periods';
import { longDay, shortDay } from '@/lib/payments/schedule';
import {
  CLAIM_KIND_LABEL,
  type ClaimView,
  formatAmount,
  LINE_LABEL,
  METHOD_LABEL,
  type MyPayHistoryView,
  PAYER_NAME,
  type PaymentKind,
  signedAmount,
  slipDownloadUrl,
  slipUrl,
} from '@/lib/payments/types';
import { cn } from '@/lib/utils';
import { APP_ROUTES } from '@/utils/constants/appInfo';
import { useWorkspace } from '@/utils/hooks/useWorkspace';
import { PortalSdk } from '@/utils/services/PortalSdk';

import { billUrl, ClaimStatusPill } from '../Admin/Payments/ClaimsList';
import {
  AdminButton,
  EmptyState,
  Icon,
  IconAction,
  NativeSelect,
  Panel,
  PanelHeader,
  Pill,
  Segmented,
  SkeletonRows,
} from '../Admin/shared/AdminUI';
import { errorText } from '../Admin/Workspace/shared';
import { ClaimDialog } from './ClaimDialog';

/*
 * Payment history (/payments/history): every payment made to the person,
 * by financial year, each with its payslip or receipt to download as a PDF,
 * and the claims they have sent. Opened from the payments box on Home. Only
 * their own money shows here.
 */

type Payment = MyPayHistoryView['payments'][number];
type View = 'payments' | 'claims';
type KindFilter = 'all' | 'pay' | 'claims' | 'other';

const KIND_OF: Record<PaymentKind, Exclude<KindFilter, 'all'>> = {
  SALARY: 'pay',
  TRIAL: 'pay',
  CLAIM: 'claims',
  ONE_OFF: 'other',
};

const KIND_ICON: Record<PaymentKind, string> = {
  SALARY: 'payments',
  TRIAL: 'payments',
  CLAIM: 'receipt_long',
  ONE_OFF: 'redeem',
};

const ROWS = 'divide-y divide-white/[0.05] auto-light:divide-black/[0.06]';
const TITLE =
  'truncate text-sm font-medium text-neutral-100 auto-light:text-neutral-900';
/*
 * A row is one line on a wide screen: what, status, amount, its PDF. On a
 * phone the amount stays beside the title and the rest goes on a second line.
 */
const AMOUNT =
  'text-right text-sm font-semibold tabular-nums text-white auto-light:text-neutral-950 sm:order-3 sm:w-24';
const STATUS = 'order-3 ml-12 flex sm:order-2 sm:ml-0';
const BREAK = 'order-2 basis-full sm:hidden';

const STAT_TONES = {
  info: 'bg-sky-500/10 text-sky-300 auto-light:text-sky-700',
  warning: 'bg-amber-500/10 text-amber-300 auto-light:text-amber-700',
  positive: 'bg-emerald-500/10 text-emerald-300 auto-light:text-emerald-700',
} as const;

/** One of the three numbers: three across even on a phone, where it is slim. */
const Stat = ({
  label,
  icon,
  tone,
  value,
  hint,
  short,
  onClick,
}: {
  label: string;
  icon: string;
  tone: keyof typeof STAT_TONES;
  /** Left out while it loads. */
  value?: string;
  hint?: string;
  /** The hint on a phone. */
  short?: string;
  onClick?: () => void;
}) => {
  const Wrapper = onClick ? 'button' : 'div';
  return (
    <Wrapper
      onClick={onClick}
      className={cn(
        'flex min-w-0 items-center gap-4 rounded-2xl border border-white/[0.07] bg-neutral-900/40 p-3 text-left transition-colors auto-light:border-black/[0.088] auto-light:bg-white sm:p-4',
        onClick &&
          'hover:border-white/15 hover:bg-neutral-900/70 auto-light:hover:border-black/[0.188]',
      )}
    >
      <span
        className={cn(
          'hidden size-11 shrink-0 items-center justify-center rounded-xl text-[22px] sm:flex',
          STAT_TONES[tone],
        )}
      >
        <Icon name={icon} />
      </span>
      <div className="min-w-0">
        <p className="truncate text-[10px] font-medium uppercase tracking-wider text-neutral-500 sm:text-[11px]">
          {label}
        </p>
        {value === undefined ? (
          <div className="mt-1.5 h-6 w-16 animate-pulse rounded bg-white/10 auto-light:bg-black/10" />
        ) : (
          <p className="truncate text-base font-semibold tabular-nums leading-tight text-white auto-light:text-neutral-950 sm:text-2xl">
            {value}
          </p>
        )}
        {hint && (
          <p className="mt-0.5 truncate text-[11px] text-neutral-500 sm:text-xs">
            <span className="sm:hidden">{short ?? hint}</span>
            <span className="hidden sm:inline">{hint}</span>
          </p>
        )}
      </div>
    </Wrapper>
  );
};

/** The day a payment counts on: when it was paid, else when it is due. */
const dayOf = (p: Payment) => p.paid?.on ?? p.dueOn;

const PaymentRow = ({
  p,
  today,
  showCompany,
}: {
  p: Payment;
  today: string;
  showCompany: boolean;
}) => {
  const facts = [
    showCompany ? p.companyName : null,
    p.slip?.number,
    p.paid?.method ? METHOD_LABEL[p.paid.method] : null,
    p.paid?.reference ? `ref ${p.paid.reference}` : null,
    p.baseNote,
    p.skipped?.reason,
  ].filter(Boolean);
  return (
    <li className="px-5 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-white/[0.05] text-[18px] text-neutral-400 auto-light:bg-black/[0.04] auto-light:text-neutral-500">
          <Icon name={KIND_ICON[p.kind]} />
        </span>
        <div className="min-w-0 flex-1 basis-40">
          <p className={TITLE}>{p.label}</p>
          <p className="truncate text-xs text-neutral-500">
            {facts.join(' · ')}
          </p>
        </div>
        <span className={STATUS}>
          {p.status === 'PAID' ? (
            <Pill tone="positive" icon="check">
              Paid {p.paid ? shortDay(p.paid.on, true) : ''}
            </Pill>
          ) : p.status === 'SKIPPED' ? (
            <Pill tone="neutral">Not paid</Pill>
          ) : (
            <Pill tone={p.dueOn < today ? 'warning' : 'info'} icon="event">
              {p.dueOn < today ? 'Was due' : 'Due'} {shortDay(p.dueOn)}
            </Pill>
          )}
        </span>
        <p className={AMOUNT}>{formatAmount(p.total, p.currency)}</p>
        <span className={BREAK} />
        {p.slip ? (
          <span className="order-4 ml-auto flex items-center justify-end gap-1 sm:ml-0 sm:w-[124px]">
            <a
              href={slipDownloadUrl(p.id)}
              download
              title={`Download ${p.slip.title.toLowerCase()} ${p.slip.number} as a PDF`}
              className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-neutral-200 ring-1 ring-inset ring-white/10 transition-colors hover:bg-white/[0.06] auto-light:text-neutral-800 auto-light:ring-black/10 auto-light:hover:bg-black/[0.04]"
            >
              <Icon name="download" className="text-[15px]" />
              {p.slip.title === 'Payslip' ? 'Payslip' : 'Receipt'}
            </a>
            <a
              href={slipUrl(p.id)}
              target="_blank"
              rel="noreferrer"
              aria-label={`Open ${p.slip.title.toLowerCase()} ${p.slip.number}`}
              title="Open the PDF"
              className="flex size-8 items-center justify-center rounded-lg text-[17px] text-neutral-400 transition-colors hover:bg-white/10 hover:text-white auto-light:text-neutral-500 auto-light:hover:bg-black/[0.06] auto-light:hover:text-neutral-950"
            >
              <Icon name="open_in_new" />
            </a>
          </span>
        ) : (
          <span className="order-4 hidden w-[124px] sm:block" />
        )}
      </div>
      {p.lines.length > 0 && (
        <ul className="ml-12 mt-1.5 space-y-0.5 text-xs text-neutral-500">
          {p.lines.map((l) => (
            <li key={l.id} className="flex justify-between gap-3">
              <span className="truncate">
                {LINE_LABEL[l.kind]}: {l.reason}
              </span>
              <span
                className={cn(
                  'tabular-nums',
                  l.amount < 0
                    ? 'text-rose-300 auto-light:text-rose-600'
                    : 'text-emerald-300 auto-light:text-emerald-600',
                )}
              >
                {signedAmount(l.amount, p.currency)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
};

const ClaimRow = ({
  c,
  today,
  onWithdraw,
}: {
  c: ClaimView;
  today: string;
  onWithdraw: (c: ClaimView) => void;
}) => (
  <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3">
    <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-white/[0.05] text-[18px] text-neutral-400 auto-light:bg-black/[0.04] auto-light:text-neutral-500">
      <Icon name="receipt_long" />
    </span>
    <div className="min-w-0 flex-1 basis-40">
      <p className={TITLE}>{c.title}</p>
      <p className="truncate text-xs text-neutral-500">
        {[
          c.companyName,
          CLAIM_KIND_LABEL[c.kind],
          `asked ${shortDay(c.createdAt.slice(0, 10), true)}`,
          c.spentOn ? `spent ${shortDay(c.spentOn)}` : null,
          c.declineReason,
          c.approveNote,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
    </div>
    <span className={STATUS}>
      <ClaimStatusPill claim={c} today={today} />
    </span>
    <p className={AMOUNT}>
      {formatAmount(c.approvedAmount ?? c.amount, c.currency)}
    </p>
    <span className={BREAK} />
    <span className="order-4 ml-auto flex items-center justify-end gap-1 sm:ml-0 sm:w-[72px]">
      {c.bill && (
        <a
          href={billUrl(c.id)}
          target="_blank"
          rel="noreferrer"
          aria-label="Open the bill"
          title="Open the bill"
          className="flex size-8 items-center justify-center rounded-lg text-[18px] text-neutral-400 transition-colors hover:bg-white/10 hover:text-white auto-light:text-neutral-500 auto-light:hover:bg-black/[0.06] auto-light:hover:text-neutral-950"
        >
          <Icon name="attach_file" />
        </a>
      )}
      {c.status === 'PENDING' && (
        <IconAction
          icon="undo"
          label="Take it back"
          onClick={() => onWithdraw(c)}
        />
      )}
    </span>
  </li>
);

export const PaymentHistoryPage = () => {
  const { workCompanies } = useWorkspace();
  const [data, setData] = useState<MyPayHistoryView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [company, setCompany] = useState('all');
  const [kind, setKind] = useState<KindFilter>('all');
  const [claiming, setClaiming] = useState(false);

  // Payments or Claims, kept in the URL so Home can open either.
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const view: View = params?.get('view') === 'claims' ? 'claims' : 'payments';
  const setView = (next: View) =>
    router.replace(
      next === 'claims' ? `${pathname}?view=claims` : (pathname ?? ''),
      { scroll: false },
    );

  const load = useCallback(async () => {
    try {
      const res = await PortalSdk.getData('/api/me/pay/history', null);
      setData(res?.data ?? null);
      setError(null);
    } catch (err) {
      setError(errorText(err, 'Could not load your payments.'));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const withdraw = async (c: ClaimView) => {
    try {
      await PortalSdk.deleteData(`/api/me/pay/claims/${c.id}`, {});
      toast.success('Taken back');
      await load();
    } catch (err) {
      toast.error(errorText(err));
    }
  };

  const companies = useMemo(
    () =>
      Array.from(
        new Set((data?.payments ?? []).map((p) => p.companyName)),
      ).filter(Boolean),
    [data],
  );
  const shown = useMemo(
    () =>
      (data?.payments ?? []).filter(
        (p) =>
          (company === 'all' || p.companyName === company) &&
          (kind === 'all' || KIND_OF[p.kind] === kind),
      ),
    [data, company, kind],
  );
  const due = shown.filter((p) => p.status === 'DUE');
  // Paid and skipped ones under the financial year they fall in, newest first.
  const years = useMemo(() => {
    const groups = new Map<string, Payment[]>();
    for (const p of shown) {
      if (p.status === 'DUE') continue;
      const fy = fyStart(dayOf(p));
      groups.set(fy, [...(groups.get(fy) ?? []), p]);
    }
    return Array.from(groups.entries()).sort(([a], [b]) => b.localeCompare(a));
  }, [shown]);

  const s = data?.summary;
  const money = (n: number) => formatAmount(n, s?.currency);
  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
  const waiting = (data?.claims ?? []).filter(
    (c) => c.status === 'PENDING',
  ).length;
  const claimCompanies = workCompanies.map(({ company: c }) => ({
    companyId: c.id,
    companyName: c.name,
  }));

  return (
    <div className="auto-theme min-h-dvh bg-neutral-950 pb-28 text-neutral-100 auto-light:bg-neutral-50 auto-light:text-neutral-900 md:pb-12 md:pl-16">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 px-4 pt-6 md:px-8">
        <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
          <div className="mr-auto flex min-w-0 flex-col gap-1">
            <span className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.2em] text-neutral-500">
              <Link
                href={APP_ROUTES.home}
                className="flex items-center gap-1 transition-colors hover:text-white auto-light:hover:text-neutral-950"
              >
                <Icon name="arrow_back" className="text-[14px]" />
                Home
              </Link>
              <ThemeToggle />
            </span>
            <h1 className="text-2xl font-semibold tracking-tight text-white auto-light:text-neutral-950 md:text-[28px]">
              Payment history
            </h1>
            <p className="text-sm text-neutral-400 auto-light:text-neutral-500">
              Everything {PAYER_NAME} has paid you, with a payslip or receipt
              for each one.
            </p>
          </div>
          {claimCompanies.length > 0 && (
            <AdminButton
              tone="primary"
              size="sm"
              icon="receipt_long"
              onClick={() => setClaiming(true)}
            >
              Claim a reimbursement
            </AdminButton>
          )}
        </div>

        <div className="grid grid-cols-3 gap-2 sm:gap-3">
          <Stat
            label="Incoming"
            icon="south_west"
            tone="info"
            value={s ? money(s.incoming.amount) : undefined}
            hint={
              s?.incoming.nextOn
                ? `Next on ${longDay(s.incoming.nextOn)}`
                : 'Nothing is due'
            }
            short={
              s?.incoming.nextOn
                ? `next ${shortDay(s.incoming.nextOn)}`
                : 'nothing due'
            }
          />
          <Stat
            label="Pending"
            icon="hourglass_top"
            tone="warning"
            value={s ? money(s.pending.amount) : undefined}
            hint={
              s?.pending.count
                ? `${plural(s.pending.count, 'claim')} waiting for an owner`
                : 'No claims are waiting'
            }
            short={
              s?.pending.count ? plural(s.pending.count, 'claim') : 'no claims'
            }
            onClick={() => setView('claims')}
          />
          <Stat
            label="Received"
            icon="check_circle"
            tone="positive"
            value={s ? money(s.received.amount) : undefined}
            hint={
              s
                ? `${plural(s.received.count, 'payment')} in ${fyLabel(s.received.since)}`
                : undefined
            }
            short={s ? `since ${shortDay(s.received.since)}` : undefined}
          />
        </div>

        {data && !data.bank?.upi && (
          <Link
            href={`${APP_ROUTES.user}?tab=pay`}
            className="flex items-center gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200 transition-colors hover:bg-amber-500/15 auto-light:text-amber-900"
          >
            <Icon name="priority_high" className="text-[20px]" />
            <span className="min-w-0 flex-1">
              <span className="font-semibold">
                Add your UPI ID to get paid.
              </span>{' '}
              We have none for you yet.
            </span>
            <span className="text-xs font-semibold">Add it</span>
          </Link>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Segmented<View>
            value={view}
            onChange={setView}
            options={[
              {
                value: 'payments',
                label: 'Payments',
                icon: 'payments',
                count: data?.payments.length,
              },
              {
                value: 'claims',
                label: 'Claims',
                icon: 'receipt_long',
                count: waiting || undefined,
              },
            ]}
          />
          {view === 'payments' && (
            <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
              <Segmented<KindFilter>
                value={kind}
                onChange={setKind}
                options={[
                  { value: 'all', label: 'All' },
                  { value: 'pay', label: 'Pay' },
                  { value: 'claims', label: 'Claims' },
                  { value: 'other', label: 'Other' },
                ]}
              />
              {companies.length > 1 && (
                <NativeSelect
                  aria-label="Company"
                  className="h-10 w-auto"
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                >
                  <option value="all">All companies</option>
                  {companies.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </div>
          )}
        </div>

        {error ? (
          <Panel>
            <EmptyState
              icon="cloud_off"
              title="We couldn’t load your payments"
              description={error}
              action={
                <AdminButton size="sm" icon="refresh" onClick={load}>
                  Try again
                </AdminButton>
              }
            />
          </Panel>
        ) : !data ? (
          <Panel>
            <SkeletonRows rows={6} />
          </Panel>
        ) : view === 'claims' ? (
          <Panel>
            <PanelHeader
              title="Your claims"
              description="An owner approves a claim, and it is paid on the Monday after."
            />
            {data.claims.length ? (
              <ul className={ROWS}>
                {data.claims.map((c) => (
                  <ClaimRow
                    key={c.id}
                    c={c}
                    today={data.today}
                    onWithdraw={withdraw}
                  />
                ))}
              </ul>
            ) : (
              <EmptyState
                icon="receipt_long"
                title="No claims yet"
                description="Paid for something for work? Claim it back with a photo of the bill."
              />
            )}
          </Panel>
        ) : !shown.length ? (
          <Panel>
            <EmptyState
              icon="account_balance_wallet"
              title={
                data.payments.length ? 'No payments match' : 'No payments yet'
              }
              description={
                data.payments.length
                  ? 'Try another filter.'
                  : 'Your pay and approved claims show here, with a payslip for each once it is paid.'
              }
            />
          </Panel>
        ) : (
          <>
            {due.length > 0 && (
              <Panel>
                <PanelHeader
                  title="Coming up"
                  description={`${plural(due.length, 'payment')} · ${formatAmount(
                    due.reduce((n, p) => n + p.total, 0),
                    due[0].currency,
                  )} to be paid`}
                />
                <ul className={ROWS}>
                  {due.map((p) => (
                    <PaymentRow
                      key={p.id}
                      p={p}
                      today={data.today}
                      showCompany={companies.length > 1}
                    />
                  ))}
                </ul>
              </Panel>
            )}
            {years.map(([fy, list]) => {
              const paid = list.filter((p) => p.status === 'PAID');
              return (
                <Panel key={fy}>
                  <PanelHeader
                    title={fyLabel(fy)}
                    description={`${plural(paid.length, 'payment')} · ${formatAmount(
                      paid.reduce((n, p) => n + p.total, 0),
                      list[0].currency,
                    )} received`}
                  />
                  <ul className={ROWS}>
                    {list.map((p) => (
                      <PaymentRow
                        key={p.id}
                        p={p}
                        today={data.today}
                        showCompany={companies.length > 1}
                      />
                    ))}
                  </ul>
                </Panel>
              );
            })}
          </>
        )}
      </div>

      {claiming && data && (
        <ClaimDialog
          autoTheme
          only="REIMBURSEMENT"
          companies={claimCompanies}
          today={data.today}
          onClose={() => setClaiming(false)}
          onDone={() => {
            setClaiming(false);
            setView('claims');
            load();
          }}
        />
      )}
      <Toaster />
    </div>
  );
};
