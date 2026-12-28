'use client';

import { useState } from 'react';
import { toast } from 'sonner';

import { dueWords, longDay } from '@/lib/payments/schedule';
import {
  type BankView,
  formatAmount,
  LINE_KINDS,
  LINE_LABEL,
  LINE_SIGN,
  type LineKind,
  type LogEntry,
  METHOD_LABEL,
  type PaymentsView,
  type PaymentView,
  signedAmount,
  slipUrl,
} from '@/lib/payments/types';
import { cn } from '@/lib/utils';
import { PortalSdk } from '@/utils/services/PortalSdk';

import {
  AdminButton,
  AdminModal,
  Field,
  Icon,
  IconAction,
  NativeSelect,
  Pill,
  TextInput,
} from '../shared/AdminUI';
import { errorText } from '../Workspace/shared';
import { PayTo } from './PayTo';

const BASE_LABEL: Record<PaymentView['kind'], string> = {
  SALARY: 'Pay for the period',
  TRIAL: 'Trial pay',
  CLAIM: 'Approved claim',
  ONE_OFF: 'Amount',
};

/**
 * One payment: what it is made of, changes to it (a bonus, a deduction, an
 * advance taken back, an offset), and what happened to it.
 */
export const PaymentDialog = ({
  payment: p,
  bank,
  today,
  canEdit,
  onClose,
  onChanged,
  onMarkPaid,
}: {
  payment: PaymentView;
  /** Where the person is paid, to pay a due one from here. */
  bank: BankView | null;
  today: string;
  canEdit: boolean;
  onClose: () => void;
  onChanged: (view: PaymentsView) => void;
  onMarkPaid: (p: PaymentView) => void;
}) => {
  const [busy, setBusy] = useState<string | null>(null);
  const [skipping, setSkipping] = useState(false);
  const [skipReason, setSkipReason] = useState('');
  const due = p.status === 'DUE';
  const money = (n: number) => formatAmount(n, p.currency);

  const act = async (key: string, body: Record<string, unknown>) => {
    setBusy(key);
    try {
      const res = await PortalSdk.postData(`/api/payments/${p.id}`, body);
      onChanged(res?.data);
      return true;
    } catch (err) {
      toast.error(errorText(err));
      return false;
    } finally {
      setBusy(null);
    }
  };

  return (
    <AdminModal
      open
      onOpenChange={(open) => !open && onClose()}
      size="md"
      icon="payments"
      title={p.name}
      description={`${p.label} · ${due ? `due ${longDay(p.dueOn)}` : longDay(p.dueOn)}`}
      footer={
        canEdit ? (
          due ? (
            <>
              {!skipping && (
                <AdminButton
                  tone="ghost"
                  size="sm"
                  icon="block"
                  onClick={() => setSkipping(true)}
                >
                  Skip this one
                </AdminButton>
              )}
              <AdminButton
                tone="primary"
                size="sm"
                icon="check"
                onClick={() => onMarkPaid(p)}
              >
                Mark paid
              </AdminButton>
            </>
          ) : p.status === 'PAID' ? (
            <AdminButton
              tone="ghost"
              size="sm"
              icon="undo"
              loading={busy === 'unpay'}
              onClick={() => act('unpay', { action: 'unpay' })}
            >
              Mark not paid
            </AdminButton>
          ) : (
            <AdminButton
              size="sm"
              icon="undo"
              loading={busy === 'unskip'}
              onClick={() => act('unskip', { action: 'unskip' })}
            >
              Back to due
            </AdminButton>
          )
        ) : undefined
      }
    >
      <div className="flex flex-col gap-5">
        <div className="flex items-center gap-2">
          {due ? (
            <Pill tone={p.dueOn < today ? 'danger' : 'neutral'} icon="schedule">
              {dueWords(p.dueOn, today)}
            </Pill>
          ) : p.status === 'PAID' ? (
            <Pill tone="positive" icon="check">
              Paid {p.paid ? longDay(p.paid.on) : ''}
            </Pill>
          ) : (
            <Pill tone="neutral" icon="block">
              Skipped
            </Pill>
          )}
          {p.paid?.method && (
            <span className="text-xs text-neutral-500">
              {METHOD_LABEL[p.paid.method]}
              {p.paid.reference ? ` · ref ${p.paid.reference}` : ''}
              {p.paid.byName ? ` · by ${p.paid.byName}` : ''}
            </span>
          )}
          {p.skipped && (
            <span className="text-xs text-neutral-500">{p.skipped.reason}</span>
          )}
          {p.slip && (
            <a
              href={slipUrl(p.id)}
              target="_blank"
              rel="noreferrer"
              className="ml-auto inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-neutral-300 ring-1 ring-white/10 hover:bg-white/[0.06]"
            >
              <Icon name="download" className="text-[15px]" />
              {p.slip.title} {p.slip.number}
            </a>
          )}
        </div>

        {/* Where to pay it, with a UPI code for the amount */}
        {due && canEdit && p.userId && (
          <PayTo
            bank={bank}
            pay={{
              name: p.name,
              amount: p.total,
              currency: p.currency,
              note: p.label,
            }}
          />
        )}

        {/* What it is made of */}
        <div className="overflow-hidden rounded-xl border border-white/[0.07]">
          <Row
            label={BASE_LABEL[p.kind]}
            note={p.baseNote}
            amount={money(p.base)}
          />
          {p.lines.map((l) => (
            <Row
              key={l.id}
              label={LINE_LABEL[l.kind]}
              note={l.reason}
              amount={signedAmount(l.amount, p.currency)}
              tone={l.amount < 0 ? 'minus' : 'plus'}
              action={
                canEdit && due ? (
                  <IconAction
                    icon="close"
                    label="Take this change off"
                    tone="danger"
                    loading={busy === l.id}
                    onClick={() =>
                      act(l.id, { action: 'removeLine', lineId: l.id })
                    }
                  />
                ) : null
              }
            />
          ))}
          <div className="flex items-center justify-between bg-white/[0.03] px-4 py-3">
            <span className="text-sm font-medium text-neutral-200">
              {due ? 'To pay' : 'Total'}
            </span>
            <span className="text-base font-semibold tabular-nums text-white">
              {money(p.total)}
            </span>
          </div>
        </div>

        {canEdit && due && skipping && (
          <div className="flex flex-col gap-2 rounded-xl border border-white/[0.07] p-4">
            <Field
              label="Why skip it?"
              hint="It won't be paid; you can bring it back."
            >
              <TextInput
                autoFocus
                value={skipReason}
                onChange={(e) => setSkipReason(e.target.value)}
                placeholder="e.g. unpaid leave this month"
              />
            </Field>
            <div className="flex justify-end gap-2">
              <AdminButton
                tone="ghost"
                size="sm"
                onClick={() => setSkipping(false)}
              >
                Cancel
              </AdminButton>
              <AdminButton
                tone="danger"
                size="sm"
                icon="block"
                loading={busy === 'skip'}
                disabled={!skipReason.trim()}
                onClick={async () => {
                  if (await act('skip', { action: 'skip', reason: skipReason }))
                    setSkipping(false);
                }}
              >
                Skip
              </AdminButton>
            </div>
          </div>
        )}

        {canEdit && due && !skipping && (
          <AddChange
            currency={p.currency}
            busy={busy === 'add'}
            onAdd={(body) => act('add', { action: 'addLine', ...body })}
          />
        )}

        <History log={p.log} />
      </div>
    </AdminModal>
  );
};

const Row = ({
  label,
  note,
  amount,
  tone,
  action,
}: {
  label: string;
  note?: string | null;
  amount: string;
  tone?: 'plus' | 'minus';
  action?: React.ReactNode;
}) => (
  <div className="flex items-center gap-3 border-b border-white/[0.05] px-4 py-3">
    <div className="min-w-0 flex-1">
      <p className="text-sm text-neutral-200">{label}</p>
      {note && <p className="truncate text-xs text-neutral-500">{note}</p>}
    </div>
    <span
      className={cn(
        'text-sm tabular-nums',
        tone === 'minus'
          ? 'text-rose-300'
          : tone === 'plus'
            ? 'text-emerald-300'
            : 'text-neutral-200',
      )}
    >
      {amount}
    </span>
    {action}
  </div>
);

/** Adds a bonus, deduction, advance taken back, offset or other change. */
const AddChange = ({
  currency,
  busy,
  onAdd,
}: {
  currency: string;
  busy: boolean;
  onAdd: (body: {
    kind: LineKind;
    amount: number;
    reason: string;
  }) => Promise<boolean>;
}) => {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<LineKind>('BONUS');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const either = LINE_SIGN[kind] === 0;

  if (!open)
    return (
      <AdminButton
        size="sm"
        icon="add"
        className="self-start"
        onClick={() => setOpen(true)}
      >
        Change or offset this payment
      </AdminButton>
    );

  const value = Number(amount);
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-white/[0.07] p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="What kind">
          <NativeSelect
            value={kind}
            onChange={(e) => setKind(e.target.value as LineKind)}
          >
            {LINE_KINDS.map((k) => (
              <option key={k} value={k}>
                {LINE_LABEL[k]}{' '}
                {LINE_SIGN[k] > 0
                  ? '(+)'
                  : LINE_SIGN[k] < 0
                    ? '(−)'
                    : '(+ or −)'}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field
          label={`Amount (${currency === 'INR' ? '₹' : currency})`}
          hint={
            either ? 'Put a minus sign in front to take money off.' : undefined
          }
        >
          <TextInput
            type="number"
            inputMode="numeric"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder={either ? 'e.g. -500' : 'e.g. 2000'}
          />
        </Field>
      </div>
      <Field
        label="Reason"
        hint="Shows on the payment and, later, on the payslip."
      >
        <TextInput
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. Diwali bonus"
        />
      </Field>
      <div className="flex justify-end gap-2">
        <AdminButton tone="ghost" size="sm" onClick={() => setOpen(false)}>
          Cancel
        </AdminButton>
        <AdminButton
          tone="primary"
          size="sm"
          icon="add"
          loading={busy}
          disabled={!value || !reason.trim()}
          onClick={async () => {
            if (await onAdd({ kind, amount: value, reason })) {
              setAmount('');
              setReason('');
              setOpen(false);
            }
          }}
        >
          Add
        </AdminButton>
      </div>
    </div>
  );
};

export const History = ({ log }: { log: LogEntry[] }) =>
  log.length ? (
    <div>
      <p className="mb-2 text-xs font-medium uppercase tracking-wide text-neutral-500">
        Changes
      </p>
      <ul className="flex flex-col gap-2">
        {log.map((e, i) => (
          <li key={i} className="flex gap-3 text-xs">
            <span className="w-24 shrink-0 text-neutral-600">
              {new Date(e.at).toLocaleDateString('en-GB', {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
              })}
            </span>
            <span className="text-neutral-400">
              {e.text}
              {e.byName ? (
                <span className="text-neutral-600"> · {e.byName}</span>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  ) : null;
