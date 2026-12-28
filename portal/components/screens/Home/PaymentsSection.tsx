'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { shortDay, todayIst } from '@/lib/payments/schedule';
import { formatAmount, type MyPayView } from '@/lib/payments/types';
import { cn } from '@/lib/utils';
import { APP_ROUTES } from '@/utils/constants/appInfo';
import { PortalSdk } from '@/utils/services/PortalSdk';

import { Icon, Spin } from '../Admin/shared/AdminUI';
import { errorText } from '../Admin/Workspace/shared';
import { ClaimDialog } from '../Payments/ClaimDialog';

/*
 * The payments box on Home, under Your companies: what is coming to the
 * person, what they have asked for and what they were paid this financial
 * year, with their UPI ID along the bottom (shown as important while they
 * have none, because that is where they are paid). The + opens a
 * reimbursement claim or the payment history. The Reimburse shortcut opens
 * the same claim, so HomePage holds whether it is open.
 */

const STATS = {
  incoming: {
    label: 'Incoming',
    icon: 'south_west',
    tile: 'bg-sky-50',
    ink: 'text-sky-700',
  },
  pending: {
    label: 'Pending',
    icon: 'hourglass_top',
    tile: 'bg-amber-50',
    ink: 'text-amber-700',
  },
  received: {
    label: 'Received',
    icon: 'check_circle',
    tile: 'bg-emerald-50',
    ink: 'text-emerald-700',
  },
} as const;

const Stat = ({
  kind,
  amount,
  hint,
  href,
}: {
  kind: keyof typeof STATS;
  amount: string | null;
  hint: string;
  href: string;
}) => {
  const s = STATS[kind];
  return (
    <Link
      href={href}
      className={cn(
        'flex min-w-0 flex-col rounded-lg px-2 py-2 transition-opacity hover:opacity-80',
        s.tile,
      )}
    >
      <span
        className={cn(
          'flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide',
          s.ink,
        )}
      >
        <Icon name={s.icon} className="text-[13px]" />
        {s.label}
      </span>
      {amount === null ? (
        <span className="mt-1 h-5 w-14 animate-pulse rounded bg-black/[0.06]" />
      ) : (
        <span className="mt-0.5 truncate text-[15px] font-bold tabular-nums leading-tight text-neutral-900">
          {amount}
        </span>
      )}
      <span className="truncate text-[10px] text-neutral-500">{hint}</span>
    </Link>
  );
};

/** The bottom bar: the UPI ID, or a call to add it. */
const UpiBar = ({
  upi,
  loading,
  onSaved,
}: {
  upi: string | null;
  loading: boolean;
  onSaved: (view: MyPayView) => void;
}) => {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      const res = await PortalSdk.patchData('/api/me/pay/bank', {
        upi: value,
      });
      onSaved(res?.data);
      setEditing(false);
      toast.success(value.trim() ? 'UPI ID saved' : 'UPI ID removed');
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  if (loading)
    return <div className="h-10 animate-pulse border-t bg-neutral-50" />;

  if (editing)
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        className="flex items-center gap-2 border-t border-neutral-100 bg-neutral-50 px-3 py-2"
      >
        <label
          htmlFor="home-upi"
          className="text-[10px] font-bold uppercase tracking-wide text-neutral-500"
        >
          UPI
        </label>
        <input
          id="home-upi"
          autoFocus
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="name@okhdfc"
          className="h-7 min-w-0 flex-1 rounded-md border border-neutral-200 bg-white px-2 text-xs text-neutral-900 outline-none placeholder:text-neutral-400 focus:border-neutral-400"
        />
        <button
          type="submit"
          disabled={saving || (!value.trim() && !upi)}
          className="flex h-7 items-center gap-1 rounded-md bg-neutral-900 px-2.5 text-xs font-semibold text-white hover:bg-neutral-700 disabled:opacity-40"
        >
          {saving ? <Spin className="size-3" /> : 'Save'}
        </button>
        <button
          type="button"
          aria-label="Cancel"
          onClick={() => setEditing(false)}
          className="flex size-7 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-200"
        >
          <Icon name="close" className="text-[16px]" />
        </button>
      </form>
    );

  const edit = () => {
    setValue(upi ?? '');
    setEditing(true);
  };

  if (!upi)
    return (
      <button
        type="button"
        onClick={edit}
        className="flex w-full items-center gap-2 border-t border-amber-200 bg-amber-50 px-3 py-2 text-left transition-colors hover:bg-amber-100"
      >
        <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-amber-500 text-white">
          <Icon name="priority_high" className="text-[14px]" />
        </span>
        <span className="min-w-0 flex-1 text-xs leading-tight text-amber-900">
          <span className="font-bold">Add your UPI ID to get paid.</span>{' '}
          <span className="text-amber-800">We have none for you yet.</span>
        </span>
        <span className="shrink-0 rounded-md bg-amber-500 px-2 py-1 text-[11px] font-bold text-white">
          Add
        </span>
      </button>
    );

  return (
    <div className="flex items-center gap-2 border-t border-neutral-100 bg-neutral-50 px-3 py-2">
      <span className="text-[10px] font-bold uppercase tracking-wide text-neutral-500">
        UPI
      </span>
      <span className="min-w-0 flex-1 truncate text-xs font-medium text-neutral-800">
        {upi}
      </span>
      <button
        type="button"
        onClick={edit}
        className="text-[11px] font-semibold text-neutral-500 hover:text-neutral-900"
      >
        Change
      </button>
    </div>
  );
};

export const PaymentsSection = ({
  claiming,
  onClaiming,
  onCanClaim,
}: {
  /** Whether the reimbursement claim is open (the shortcut opens it too). */
  claiming: boolean;
  onClaiming: (open: boolean) => void;
  /** Told once it is known whether they have a company to claim from. */
  onCanClaim?: (can: boolean) => void;
}) => {
  const [data, setData] = useState<MyPayView | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    PortalSdk.getData('/api/me/pay', null)
      .then((res) => {
        setData(res?.data ?? null);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // The companies they work in and the one they were hired through, of
  // which they need not be a member.
  const companies = data?.companies;
  const canClaim = !!companies?.length;
  useEffect(() => {
    if (companies) onCanClaim?.(canClaim);
  }, [companies, canClaim, onCanClaim]);

  // The shortcut asked for the claim but their companies never loaded.
  useEffect(() => {
    if (!claiming || !failed) return;
    toast.error('Could not open the claim. Try again.');
    onClaiming(false);
    load();
  }, [claiming, failed, onClaiming, load]);

  // Pay and claims are a company's: nothing to show with none.
  if (companies && !canClaim) return null;

  // The claim opens from the shortcut too.
  const dialog = claiming && companies && canClaim && (
    <ClaimDialog
      light
      only="REIMBURSEMENT"
      companies={companies}
      today={data?.today ?? todayIst()}
      onClose={() => onClaiming(false)}
      onDone={(next) => {
        setData(next);
        setFailed(false);
        onClaiming(false);
      }}
    />
  );
  if (failed) return dialog || null;

  const s = data?.summary;
  const money = (n: number) => formatAmount(n, s?.currency);
  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
  const history = APP_ROUTES.paymentHistory;

  return (
    <div className="mx-4 mb-4 overflow-hidden rounded-xl bg-white shadow-md">
      <div className="flex items-center gap-2 px-3 pt-2.5">
        <Icon
          name="account_balance_wallet"
          className="text-[18px] text-neutral-700"
        />
        <h4 className="flex-1 text-sm font-bold text-neutral-900">Payments</h4>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="Payments menu"
              className="flex size-7 items-center justify-center rounded-full bg-neutral-900 text-white transition-colors hover:bg-neutral-700 data-[state=open]:bg-neutral-700"
            >
              <Icon name="add" className="text-[18px]" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56 bg-white">
            <DropdownMenuItem
              className="cursor-pointer gap-2.5 py-2"
              onSelect={() => onClaiming(true)}
            >
              <Icon
                name="receipt_long"
                className="text-[18px] text-neutral-600"
              />
              Claim a reimbursement
            </DropdownMenuItem>
            <DropdownMenuItem asChild className="cursor-pointer gap-2.5 py-2">
              <Link href={history}>
                <Icon name="history" className="text-[18px] text-neutral-600" />
                Payment history
              </Link>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="grid grid-cols-3 gap-1.5 p-3 pt-2">
        <Stat
          kind="incoming"
          amount={s ? money(s.incoming.amount) : null}
          hint={
            s?.incoming.nextOn
              ? `next ${shortDay(s.incoming.nextOn)}`
              : 'nothing due'
          }
          href={history}
        />
        <Stat
          kind="pending"
          amount={s ? money(s.pending.amount) : null}
          hint={
            s?.pending.count ? count(s.pending.count, 'claim') : 'no claims'
          }
          href={`${history}?view=claims`}
        />
        <Stat
          kind="received"
          amount={s ? money(s.received.amount) : null}
          hint={s ? `since ${shortDay(s.received.since)}` : ''}
          href={history}
        />
      </div>

      <UpiBar upi={data?.bank?.upi ?? null} loading={!data} onSaved={setData} />

      {dialog}
    </div>
  );
};
