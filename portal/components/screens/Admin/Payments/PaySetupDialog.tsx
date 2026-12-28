'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import {
  longDay,
  nextPeriod,
  payForPeriod,
  periodLabel,
  rateOn,
  shortDay,
} from '@/lib/payments/schedule';
import {
  CYCLE_LABEL,
  formatAmount,
  METHOD_LABEL,
  PAY_CYCLES,
  PAY_METHODS,
  type PayCycle,
  type PaymentsView,
  type PayMethod,
  type PayRate,
  payToText,
  type PersonPayView,
} from '@/lib/payments/types';
import { hasPermission } from '@/lib/permissions/matching';
import { useWorkspace } from '@/utils/hooks/useWorkspace';
import { PortalSdk } from '@/utils/services/PortalSdk';

import {
  AdminButton,
  AdminModal,
  DateInput,
  Field,
  Icon,
  NativeSelect,
  TextInput,
  ToggleSwitch,
} from '../shared/AdminUI';
import { errorText } from '../Workspace/shared';
import { History } from './PaymentDialog';

const ordinal = (n: number) =>
  `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;

/** Paid or Unpaid, how much, how often and from when. */
export const PaySetupDialog = ({
  companyId,
  person,
  today,
  canEdit,
  onClose,
  onSaved,
}: {
  companyId: string;
  person: PersonPayView;
  today: string;
  canEdit: boolean;
  onClose: () => void;
  onSaved: (view: PaymentsView) => void;
}) => {
  const s = person.setup;
  const had = !!s?.rates.length;
  const [paid, setPaid] = useState(!!s?.paid);
  const [amount, setAmount] = useState(s?.amount ? String(s.amount) : '');
  const [cycle, setCycle] = useState<PayCycle>(s?.cycle ?? 'MONTHLY');
  const [payDay, setPayDay] = useState(s?.payDay ?? 1);
  const [startDate, setStartDate] = useState(s?.startDate ?? today);
  const [endDate, setEndDate] = useState(s?.endDate ?? '');
  const [method, setMethod] = useState<PayMethod | ''>(s?.method ?? '');
  const [note, setNote] = useState(s?.note ?? '');
  const value = Math.round(Number(amount)) || 0;
  const changed = had && s && value > 0 && value !== s.amount;
  const [effectiveFrom, setEffectiveFrom] = useState(() => {
    if (!s || !had) return today;
    return nextPeriod(s, today)?.start ?? today;
  });
  const [saving, setSaving] = useState(false);

  // The next pay date as the form stands.
  const preview = useMemo(() => {
    if (!paid || value <= 0) return null;
    let rates: PayRate[] = [{ amount: value, from: startDate }];
    if (changed && s)
      rates = [
        ...s.rates.filter((r) => r.from < effectiveFrom),
        { amount: value, from: effectiveFrom },
      ];
    const draft = {
      cycle,
      payDay,
      startDate,
      endDate: endDate || null,
      rates,
    };
    const period = nextPeriod(draft, today);
    if (!period) return null;
    return {
      period,
      label: periodLabel(cycle, period),
      pay: payForPeriod(draft, period),
    };
  }, [
    paid,
    value,
    changed,
    s,
    effectiveFrom,
    cycle,
    payDay,
    startDate,
    endDate,
    today,
  ]);

  const save = async () => {
    setSaving(true);
    try {
      const res = await PortalSdk.putData('/api/payments/setup', {
        companyId,
        userId: person.userId,
        paid,
        amount: value,
        cycle,
        payDay,
        startDate,
        endDate: endDate || null,
        method: method || null,
        note,
        effectiveFrom: changed ? effectiveFrom : undefined,
      });
      toast.success(
        paid ? `Saved ${person.name}'s pay` : `${person.name} is Unpaid`,
      );
      onSaved(res?.data);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  const hint = person.suggestion;
  const showHint = !!hint && !had && canEdit;

  return (
    <AdminModal
      open
      onOpenChange={(open) => !open && onClose()}
      size="md"
      icon="person"
      title={`${person.name}'s pay`}
      description={person.title ?? undefined}
      footer={
        canEdit ? (
          <>
            <AdminButton tone="ghost" size="sm" onClick={onClose}>
              Cancel
            </AdminButton>
            <AdminButton
              tone="primary"
              size="sm"
              icon="check"
              loading={saving}
              disabled={paid && value <= 0}
              onClick={save}
            >
              Save
            </AdminButton>
          </>
        ) : undefined
      }
    >
      <fieldset disabled={!canEdit} className="flex flex-col gap-4">
        <ToggleSwitch
          checked={paid}
          onChange={setPaid}
          label="Paid"
          description="Off for people who work for free: no pay dates, no payslips."
        />

        {paid && showHint && hint && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-sky-500/20 bg-sky-500/[0.06] px-4 py-3 text-sm text-sky-200">
            <Icon name="lightbulb" className="text-[18px]" />
            <span className="flex-1">
              Their{' '}
              {hint.from === 'offer' ? 'offer letter says' : 'trial terms say'}{' '}
              {formatAmount(hint.amount, hint.currency)} a month from{' '}
              {shortDay(hint.startDate, true)}.
            </span>
            <AdminButton
              size="sm"
              onClick={() => {
                setAmount(String(hint.amount));
                setCycle('MONTHLY');
                setStartDate(hint.startDate);
              }}
            >
              Use this
            </AdminButton>
          </div>
        )}

        {paid && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Amount (₹)" required>
                <TextInput
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="e.g. 15000"
                />
              </Field>
              <Field label="How often">
                <NativeSelect
                  value={cycle}
                  onChange={(e) => setCycle(e.target.value as PayCycle)}
                >
                  {PAY_CYCLES.map((c) => (
                    <option key={c} value={c}>
                      {CYCLE_LABEL[c]}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            </div>

            {changed && (
              <Field
                label="New amount starts"
                hint={`Pay before this stays at ${formatAmount(rateOn(s!.rates, today))}.`}
              >
                <DateInput
                  value={effectiveFrom}
                  onChange={(e) => setEffectiveFrom(e.target.value || today)}
                />
              </Field>
            )}

            {cycle === 'MONTHLY' ? (
              <Field
                label="Pay day"
                hint="Pays for the month before. A Saturday or Sunday moves to the Monday after."
              >
                <NativeSelect
                  value={payDay}
                  onChange={(e) => setPayDay(Number(e.target.value))}
                >
                  {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                    <option key={d} value={d}>
                      {d === 1
                        ? '1st of the month (usual)'
                        : `${ordinal(d)} of the month`}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            ) : (
              <p className="text-xs text-neutral-500">
                Paid on Mondays for the{' '}
                {cycle === 'WEEKLY' ? 'week' : 'two weeks'} before.
              </p>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="First paid day">
                <DateInput
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value || today)}
                />
              </Field>
              <Field label="Last paid day" hint="Only if they are leaving.">
                <DateInput
                  value={endDate}
                  min={startDate}
                  onChange={(e) => setEndDate(e.target.value)}
                />
              </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Usually paid by"
                hint={
                  payToText(person.bank) ??
                  'No bank details yet; they add them on their Pay page.'
                }
              >
                <NativeSelect
                  value={method}
                  onChange={(e) => setMethod(e.target.value as PayMethod | '')}
                >
                  <option value="">Not set</option>
                  {PAY_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {METHOD_LABEL[m]}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field label="Note">
                <TextInput
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Only owners see this"
                />
              </Field>
            </div>

            {preview && (
              <div className="flex items-center gap-3 rounded-xl border border-white/[0.07] bg-white/[0.02] px-4 py-3">
                <Icon name="event" className="text-[20px] text-neutral-400" />
                <div className="min-w-0 flex-1 text-sm">
                  <p className="text-neutral-200">
                    Next pay: {longDay(preview.period.dueOn)}
                  </p>
                  <p className="text-xs text-neutral-500">
                    {preview.label}
                    {preview.pay.note ? ` · ${preview.pay.note}` : ''}
                  </p>
                </div>
                <span className="text-base font-semibold tabular-nums text-white">
                  {formatAmount(preview.pay.amount)}
                </span>
              </div>
            )}
            {!had && (
              <p className="text-xs text-neutral-600">
                Pay dates are listed from today, so months already paid by hand
                don’t show as owed.
              </p>
            )}
          </>
        )}

        {s && s.rates.length > 1 && (
          <div>
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-neutral-500">
              Pay over time
            </p>
            <ul className="flex flex-col gap-1 text-xs text-neutral-400">
              {[...s.rates].reverse().map((r) => (
                <li key={r.from} className="flex justify-between">
                  <span>From {shortDay(r.from, true)}</span>
                  <span className="tabular-nums text-neutral-200">
                    {formatAmount(r.amount, s.currency)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {s && <History log={s.log} />}
      </fieldset>

      <HiringCompany
        companyId={companyId}
        person={person}
        canEdit={canEdit}
        onSaved={onSaved}
      />
    </AdminModal>
  );
};

/**
 * The company they were hired through. Their pay, claims and payslips are
 * linked to it whether or not they are a member of it, and an owner can
 * hire them through another company instead.
 */
const HiringCompany = ({
  companyId,
  person,
  canEdit,
  onSaved,
}: {
  companyId: string;
  person: PersonPayView;
  canEdit: boolean;
  onSaved: (view: PaymentsView) => void;
}) => {
  const { workCompanies } = useWorkspace();
  const hiring = person.hiring;
  const [changing, setChanging] = useState(false);
  const [picked, setPicked] = useState(hiring?.companyId ?? companyId);
  const [saving, setSaving] = useState(false);
  // The form opens at the end of a long dialog: bring it into view.
  const form = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (changing)
      form.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [changing]);

  // The companies whose payments they manage, and the one it is now.
  const choices = useMemo(() => {
    const list = workCompanies
      .filter((c) => hasPermission(c.permissions, 'payments:edit'))
      .map((c) => ({ id: c.company.id, name: c.company.name }));
    if (hiring && !list.some((c) => c.id === hiring.companyId))
      list.push({ id: hiring.companyId, name: hiring.companyName });
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }, [workCompanies, hiring]);
  const pickedName = choices.find((c) => c.id === picked)?.name ?? '';

  const save = async () => {
    setSaving(true);
    try {
      const res = await PortalSdk.putData('/api/payments/hiring', {
        companyId,
        userId: person.userId,
        hiringCompanyId: picked,
      });
      toast.success(`${person.name} is hired through ${pickedName}`);
      onSaved(res?.data);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-5 rounded-xl border border-white/[0.07] bg-white/[0.02] px-4 py-3 auto-light:border-neutral-200 auto-light:bg-neutral-50">
      <div className="flex flex-wrap items-center gap-3">
        <Icon name="apartment" className="text-[20px] text-neutral-400" />
        <div className="min-w-0 flex-1 text-sm">
          <p className="text-neutral-200 auto-light:text-neutral-800">
            {hiring
              ? `Hired through ${hiring.companyName}`
              : 'No hiring company'}
            {!person.member && (
              <span className="text-neutral-500"> · not a member here</span>
            )}
          </p>
          <p className="text-xs text-neutral-500">
            Their pay, claims and payslips stay with their hiring company, also
            when they aren’t a member of it.
          </p>
        </div>
        {canEdit && !changing && choices.length > 1 && (
          <AdminButton size="sm" onClick={() => setChanging(true)}>
            Change
          </AdminButton>
        )}
      </div>
      {changing && (
        <div ref={form} className="mt-3 flex flex-col gap-3">
          <Field
            label="Hire them through"
            hint="Changing it usually means a new set of documents to sign from that company. Their pay set-up doesn’t move: set their pay up there."
          >
            <NativeSelect
              value={picked}
              onChange={(e) => setPicked(e.target.value)}
            >
              {choices.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <div className="flex justify-end gap-2">
            <AdminButton
              tone="ghost"
              size="sm"
              onClick={() => {
                setChanging(false);
                setPicked(hiring?.companyId ?? companyId);
              }}
            >
              Keep it
            </AdminButton>
            <AdminButton
              tone="primary"
              size="sm"
              loading={saving}
              disabled={!picked || picked === hiring?.companyId}
              onClick={save}
            >
              Change hiring company
            </AdminButton>
          </div>
        </div>
      )}
    </div>
  );
};
