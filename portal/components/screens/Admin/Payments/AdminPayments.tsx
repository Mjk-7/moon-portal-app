'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { dueWords, longDay, payDayWords } from '@/lib/payments/schedule';
import {
  CYCLE_PER,
  formatAmount,
  METHOD_LABEL,
  type PaymentsView,
  type PaymentView,
  type PersonPayView,
} from '@/lib/payments/types';
import { cn } from '@/lib/utils';
import { useWorkspace } from '@/utils/hooks/useWorkspace';
import { PortalSdk } from '@/utils/services/PortalSdk';

import {
  AdminButton,
  EmptyState,
  Icon,
  Panel,
  PanelHeader,
  Pill,
  Segmented,
  SkeletonRows,
  StatCard,
  UserAvatar,
} from '../shared/AdminUI';
import { CompanyPicker, errorText, NeedsCompany } from '../Workspace/shared';
import { AddPaymentDialog, MondayTaskDialog } from './AddPaymentDialog';
import { ClaimDialog, ClaimsList } from './ClaimsList';
import { MarkPaidDialog, type MarkPaidTarget } from './MarkPaidDialog';
import { PaymentDialog } from './PaymentDialog';
import { PaySetupDialog } from './PaySetupDialog';

/*
 * Admin > Administration > Payments: one company at a time.
 *   Upcoming  what is due, grouped by pay date, each with Mark paid
 *   Claims    what people asked to be paid; approved ones go on a Monday
 *   Paid      what was paid or skipped, by month
 *   People    who is Paid or Unpaid, how much and how often
 * Pay dates come from each person's set-up (lib/payments/schedule).
 */

type View = 'upcoming' | 'claims' | 'paid' | 'people';
const VIEWS: View[] = ['upcoming', 'claims', 'paid', 'people'];

export const AdminPayments = ({
  selectedCompanyId,
  onSelectCompany,
}: {
  selectedCompanyId: string | null;
  onSelectCompany: (companyId: string) => void;
}) => {
  const { workCompanies, can } = useWorkspace();
  const readable = workCompanies.filter(
    (c) => !c.company.isPersonal && can(c.company.id, 'payments:read'),
  );
  const companyId = readable.some((c) => c.company.id === selectedCompanyId)
    ? selectedCompanyId
    : (readable[0]?.company.id ?? null);

  const [view, setView] = useState<View>('upcoming');
  const [openClaimId, setOpenClaimId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [pickingTaskUser, setPickingTaskUser] = useState(false);

  // Links from notifications open a view: /admin?tab=payments&view=claims
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get('view');
    if (VIEWS.includes(asked as View)) setView(asked as View);
  }, []);
  const [data, setData] = useState<PaymentsView | null>(null);
  const [loading, setLoading] = useState(false);
  const [openPaymentId, setOpenPaymentId] = useState<string | null>(null);
  const [setupUserId, setSetupUserId] = useState<string | null>(null);
  const [markPaid, setMarkPaid] = useState<MarkPaidTarget | null>(null);

  // Only the latest request counts: a slower answer for the company that was
  // open before must not replace this company's payments.
  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    if (!companyId) return;
    const seq = ++loadSeq.current;
    setLoading(true);
    try {
      const res = await PortalSdk.getData(
        `/api/payments?companyId=${companyId}`,
        null,
      );
      if (seq === loadSeq.current) setData(res?.data ?? null);
    } catch (err) {
      if (seq === loadSeq.current) toast.error(errorText(err));
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [companyId]);

  useEffect(() => {
    setData(null);
    load();
  }, [load]);

  const payments = useMemo(
    () => [...(data?.upcoming ?? []), ...(data?.history ?? [])],
    [data],
  );
  const openPayment = payments.find((p) => p.id === openPaymentId) ?? null;
  const setupPerson =
    data?.people.find((p) => p.userId === setupUserId) ?? null;
  const openClaim = data?.claims.find((c) => c.id === openClaimId) ?? null;
  const waitingClaims =
    data?.claims.filter((c) => c.status === 'PENDING').length ?? 0;

  if (!companyId)
    return (
      <NeedsCompany text="Payments are kept by company owners, and by anyone they give the payments permission." />
    );

  const canEdit = !!data?.canEdit;
  const paidCount = data?.people.filter((p) => p.setup?.paid).length ?? 0;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <CompanyPicker
            companies={readable}
            value={companyId}
            onChange={onSelectCompany}
          />
          {canEdit && (
            <AdminButton size="sm" icon="add" onClick={() => setAdding(true)}>
              Add a payment
            </AdminButton>
          )}
        </div>
        <Segmented<View>
          value={view}
          onChange={setView}
          options={[
            {
              value: 'upcoming',
              label: 'Upcoming',
              icon: 'event_upcoming',
              count: data?.upcoming.length,
            },
            {
              value: 'claims',
              label: 'Claims',
              icon: 'receipt_long',
              count: waitingClaims || undefined,
            },
            { value: 'paid', label: 'Paid', icon: 'task_alt' },
            {
              value: 'people',
              label: 'People',
              icon: 'group',
              count: data ? paidCount : undefined,
            },
          ]}
        />
      </div>

      {data && <Summary data={data} />}

      {!data ? (
        <Panel>
          <SkeletonRows rows={4} />
        </Panel>
      ) : view === 'upcoming' ? (
        <>
          <UpcomingList
            data={data}
            canEdit={canEdit}
            onOpen={setOpenPaymentId}
            onMarkPaid={setMarkPaid}
            onPeople={() => setView('people')}
          />
          <MondayNote
            data={data}
            canEdit={canEdit}
            onChange={() => setPickingTaskUser(true)}
          />
        </>
      ) : view === 'claims' ? (
        <>
          <ClaimsList data={data} canEdit={canEdit} onOpen={setOpenClaimId} />
          <MondayNote
            data={data}
            canEdit={canEdit}
            onChange={() => setPickingTaskUser(true)}
          />
        </>
      ) : view === 'paid' ? (
        <PaidList data={data} onOpen={setOpenPaymentId} />
      ) : (
        <PeopleList data={data} canEdit={canEdit} onOpen={setSetupUserId} />
      )}

      {loading && data && (
        <p className="text-xs text-neutral-600">Refreshing…</p>
      )}

      {data && openPayment && (
        <PaymentDialog
          payment={openPayment}
          bank={
            data.people.find((x) => x.userId === openPayment.userId)?.bank ??
            null
          }
          today={data.today}
          canEdit={canEdit}
          onClose={() => setOpenPaymentId(null)}
          onChanged={setData}
          onMarkPaid={(p) => setMarkPaid(oneTarget(data, p))}
        />
      )}

      {data && openClaim && (
        <ClaimDialog
          claim={openClaim}
          today={data.today}
          canEdit={canEdit}
          onClose={() => setOpenClaimId(null)}
          onChanged={setData}
        />
      )}

      {data && adding && (
        <AddPaymentDialog
          data={data}
          onClose={() => setAdding(false)}
          onDone={(next) => {
            setData(next);
            setAdding(false);
            setView('upcoming');
          }}
        />
      )}

      {data && pickingTaskUser && (
        <MondayTaskDialog
          data={data}
          onClose={() => setPickingTaskUser(false)}
          onDone={(next) => {
            setData(next);
            setPickingTaskUser(false);
          }}
        />
      )}

      {data && setupPerson && (
        <PaySetupDialog
          companyId={companyId}
          person={setupPerson}
          today={data.today}
          canEdit={canEdit}
          onClose={() => setSetupUserId(null)}
          onSaved={(next) => {
            setData(next);
            setSetupUserId(null);
          }}
        />
      )}

      {data && markPaid && (
        <MarkPaidDialog
          companyId={companyId}
          target={markPaid}
          today={data.today}
          onClose={() => setMarkPaid(null)}
          onDone={(next) => {
            setData(next);
            setMarkPaid(null);
            setOpenPaymentId(null);
          }}
        />
      )}
    </div>
  );
};

/** Who gets the Monday task, under Upcoming. */
const MondayNote = ({
  data,
  canEdit,
  onChange,
}: {
  data: PaymentsView;
  canEdit: boolean;
  onChange: () => void;
}) => {
  const who = data.people.find((p) => p.userId === data.mondayTaskUserId);
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 px-1 text-xs text-neutral-500">
      <Icon name="event_repeat" className="text-[16px]" />
      Claims, trial pay and one-off payments are paid on Mondays.
      {who
        ? ` ${who.name} gets a task for each one.`
        : ' Nobody gets a task for them yet.'}
      {canEdit && (
        <button
          type="button"
          onClick={onChange}
          className="font-medium text-neutral-300 underline-offset-2 hover:underline"
        >
          Change
        </button>
      )}
    </p>
  );
};

/** Mark paid for one payment, with how and where the person is paid. */
const oneTarget = (data: PaymentsView, p: PaymentView): MarkPaidTarget => {
  const person = data.people.find((x) => x.userId === p.userId);
  return {
    kind: 'one',
    payment: p,
    method: person?.setup?.method ?? null,
    bank: person?.bank ?? null,
  };
};

/* --------------------------------- summary -------------------------------- */

const sum = (list: PaymentView[]) => list.reduce((s, p) => s + p.total, 0);

const Summary = ({ data }: { data: PaymentsView }) => {
  const late = data.upcoming.filter((p) => p.dueOn < data.today);
  const next = data.upcoming.find((p) => p.dueOn >= data.today);
  const nextGroup = next
    ? data.upcoming.filter((p) => p.dueOn === next.dueOn)
    : [];
  const month = data.today.slice(0, 7);
  const paidThisMonth = data.history.filter(
    (p) => p.status === 'PAID' && p.paid?.on.startsWith(month),
  );
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {late.length ? (
        <StatCard
          icon="schedule"
          tone="danger"
          label="Late"
          value={formatAmount(sum(late))}
          hint={`${late.length} ${late.length === 1 ? 'payment' : 'payments'} past their date`}
        />
      ) : (
        <StatCard
          icon="event"
          tone="info"
          label="Next pay date"
          value={next ? longDay(next.dueOn) : 'None'}
          hint={
            next
              ? `${formatAmount(sum(nextGroup))} to ${nextGroup.length} ${nextGroup.length === 1 ? 'person' : 'people'}`
              : 'Nothing due in the next 5 weeks'
          }
        />
      )}
      <StatCard
        icon="pending_actions"
        label="Due in the next 5 weeks"
        value={formatAmount(sum(data.upcoming))}
        hint={`${data.upcoming.length} ${data.upcoming.length === 1 ? 'payment' : 'payments'}`}
      />
      <StatCard
        icon="task_alt"
        tone="positive"
        label="Paid this month"
        value={formatAmount(sum(paidThisMonth))}
        hint={`${paidThisMonth.length} ${paidThisMonth.length === 1 ? 'payment' : 'payments'}`}
      />
    </div>
  );
};

/* -------------------------------- upcoming -------------------------------- */

const groupBy = <T,>(list: T[], key: (t: T) => string) => {
  const out: Array<{ key: string; items: T[] }> = [];
  for (const item of list) {
    const k = key(item);
    const last = out[out.length - 1];
    if (last?.key === k) last.items.push(item);
    else out.push({ key: k, items: [item] });
  }
  return out;
};

const UpcomingList = ({
  data,
  canEdit,
  onOpen,
  onMarkPaid,
  onPeople,
}: {
  data: PaymentsView;
  canEdit: boolean;
  onOpen: (id: string) => void;
  onMarkPaid: (t: MarkPaidTarget) => void;
  onPeople: () => void;
}) => {
  if (!data.upcoming.length)
    return (
      <Panel>
        <EmptyState
          icon="event_available"
          title="Nothing due in the next 5 weeks"
          description="Set people as Paid in People and their pay dates show up here."
          action={
            <AdminButton size="sm" icon="group" onClick={onPeople}>
              Go to People
            </AdminButton>
          }
        />
      </Panel>
    );
  return (
    <div className="flex flex-col gap-4">
      {groupBy(data.upcoming, (p) => p.dueOn).map(({ key: dueOn, items }) => {
        const late = dueOn < data.today;
        return (
          <Panel key={dueOn} className={cn(late && 'border-rose-500/25')}>
            <PanelHeader
              title={longDay(dueOn)}
              description={`${items.length} ${items.length === 1 ? 'payment' : 'payments'} · ${formatAmount(sum(items))}`}
              actions={
                <>
                  <Pill
                    tone={
                      late
                        ? 'danger'
                        : dueOn === data.today
                          ? 'warning'
                          : 'neutral'
                    }
                  >
                    {dueWords(dueOn, data.today)}
                  </Pill>
                  {canEdit && items.length > 1 && (
                    <AdminButton
                      size="sm"
                      icon="done_all"
                      onClick={() =>
                        onMarkPaid({
                          kind: 'all',
                          dueOn,
                          count: items.length,
                          total: sum(items),
                        })
                      }
                    >
                      Mark all paid
                    </AdminButton>
                  )}
                </>
              }
            />
            <div className="divide-y divide-white/[0.05]">
              {items.map((p) => (
                <PaymentRow
                  key={p.id}
                  payment={p}
                  onOpen={() => onOpen(p.id)}
                  action={
                    canEdit ? (
                      <AdminButton
                        size="sm"
                        tone="secondary"
                        icon="check"
                        onClick={(e) => {
                          e.stopPropagation();
                          onMarkPaid(oneTarget(data, p));
                        }}
                      >
                        Mark paid
                      </AdminButton>
                    ) : null
                  }
                />
              ))}
            </div>
          </Panel>
        );
      })}
    </div>
  );
};

const PaymentRow = ({
  payment: p,
  onOpen,
  action,
  status,
}: {
  payment: PaymentView;
  onOpen: () => void;
  action?: React.ReactNode;
  status?: React.ReactNode;
}) => {
  const changes = p.total - p.base;
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => e.key === 'Enter' && onOpen()}
      className="flex cursor-pointer items-center gap-3 px-5 py-3 transition-colors hover:bg-white/[0.03] focus-visible:bg-white/[0.04] focus-visible:outline-none"
    >
      <UserAvatar src={p.avatar} name={p.name} size={36} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-neutral-100">
          {p.name}
        </p>
        <p className="truncate text-xs text-neutral-500">
          {p.label}
          {p.baseNote ? ` · ${p.baseNote}` : ''}
        </p>
      </div>
      {status}
      <div className="text-right">
        <p className="text-sm font-semibold tabular-nums text-white">
          {formatAmount(p.total, p.currency)}
        </p>
        {changes !== 0 && (
          <p className="text-[11px] text-neutral-500">
            {p.lines.length} {p.lines.length === 1 ? 'change' : 'changes'}
          </p>
        )}
      </div>
      {action}
    </div>
  );
};

/* ---------------------------------- paid ---------------------------------- */

const monthName = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

const PaidList = ({
  data,
  onOpen,
}: {
  data: PaymentsView;
  onOpen: (id: string) => void;
}) => {
  if (!data.history.length)
    return (
      <Panel>
        <EmptyState
          icon="receipt_long"
          title="Nothing paid yet"
          description="Payments you mark paid or skip are kept here."
        />
      </Panel>
    );
  return (
    <div className="flex flex-col gap-4">
      {groupBy(data.history, (p) => p.dueOn.slice(0, 7)).map(
        ({ key, items }) => {
          const paid = items.filter((p) => p.status === 'PAID');
          const skipped = items.length - paid.length;
          return (
            <Panel key={key}>
              <PanelHeader
                title={monthName(`${key}-01`)}
                description={`${paid.length} paid · ${formatAmount(sum(paid))}${skipped ? ` · ${skipped} skipped` : ''}`}
              />
              <div className="divide-y divide-white/[0.05]">
                {items.map((p) => (
                  <PaymentRow
                    key={p.id}
                    payment={p}
                    onOpen={() => onOpen(p.id)}
                    status={
                      p.status === 'PAID' && p.paid ? (
                        <span className="hidden text-xs text-neutral-500 sm:block">
                          {p.paid.method
                            ? `${METHOD_LABEL[p.paid.method]} · `
                            : ''}
                          {longDay(p.paid.on)}
                        </span>
                      ) : (
                        <Pill tone="neutral" icon="block">
                          Skipped
                        </Pill>
                      )
                    }
                  />
                ))}
              </div>
            </Panel>
          );
        },
      )}
    </div>
  );
};

/* --------------------------------- people --------------------------------- */

const PeopleList = ({
  data,
  canEdit,
  onOpen,
}: {
  data: PaymentsView;
  canEdit: boolean;
  onOpen: (userId: string) => void;
}) => {
  const people = [...data.people].sort(
    (a, b) => Number(!!b.setup?.paid) - Number(!!a.setup?.paid),
  );
  const paid = people.filter((p) => p.setup?.paid).length;
  return (
    <Panel>
      <PanelHeader
        title="People"
        description={`${paid} paid · ${people.length - paid} unpaid. Someone not set up is Unpaid.`}
      />
      {!people.length ? (
        <EmptyState icon="group" title="No one in this company yet" />
      ) : (
        <div className="divide-y divide-white/[0.05]">
          {people.map((p) => (
            <PersonRow
              key={p.userId}
              person={p}
              companyId={data.companyId}
              canEdit={canEdit}
              onOpen={() => onOpen(p.userId)}
            />
          ))}
        </div>
      )}
    </Panel>
  );
};

const PersonRow = ({
  person: p,
  companyId,
  canEdit,
  onOpen,
}: {
  person: PersonPayView;
  /** The company whose Payments this is. */
  companyId: string;
  canEdit: boolean;
  onOpen: () => void;
}) => {
  const s = p.setup;
  const paid = !!s?.paid;
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => e.key === 'Enter' && onOpen()}
      className="flex cursor-pointer flex-wrap items-center gap-3 px-5 py-3 transition-colors hover:bg-white/[0.03] focus-visible:bg-white/[0.04] focus-visible:outline-none"
    >
      <UserAvatar src={p.avatar} name={p.name} size={36} />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 truncate text-sm font-medium text-neutral-100">
          {p.name}
          {p.isOwner && (
            <span className="text-[11px] font-normal text-neutral-500">
              Owner
            </span>
          )}
          {!p.member ? (
            <span className="text-[11px] font-normal text-amber-400/90 auto-light:text-amber-700">
              Hired here · not a member
            </span>
          ) : (
            p.hiring &&
            p.hiring.companyId !== companyId && (
              <span className="text-[11px] font-normal text-neutral-500">
                Hired through {p.hiring.companyName}
              </span>
            )
          )}
        </p>
        <p className="truncate text-xs text-neutral-500">
          {paid && s
            ? `${formatAmount(s.amount, s.currency)} ${CYCLE_PER[s.cycle]} · ${payDayWords(s.cycle, s.payDay)}`
            : p.suggestion
              ? `${p.suggestion.from === 'offer' ? 'Offer letter' : 'Trial terms'}: ${formatAmount(p.suggestion.amount, p.suggestion.currency)} a month`
              : p.title || 'Not paid'}
        </p>
      </div>
      {paid ? (
        p.next ? (
          <div className="text-right">
            <p className="text-[11px] uppercase tracking-wide text-neutral-500">
              Next
            </p>
            <p className="text-xs text-neutral-300">
              {longDay(p.next.dueOn)} ·{' '}
              <span className="font-medium tabular-nums text-white">
                {formatAmount(p.next.amount, p.next.currency)}
              </span>
            </p>
          </div>
        ) : (
          <Pill tone="neutral">No more pay dates</Pill>
        )
      ) : (
        <Pill tone="neutral">Unpaid</Pill>
      )}
      {canEdit && (
        <Icon name="chevron_right" className="text-[20px] text-neutral-600" />
      )}
    </div>
  );
};
