import { fyStart } from '@/lib/budget/periods';
import { db } from '@/lib/mongodb/db-client';
import { MEMBER_STATUS } from '@/models/workspace';

import { bankView } from './bank';
import { claimView, paymentsOf } from './claims';
import { hiringCompanyOf } from './hiring';
import {
  addDays,
  nextPeriod,
  payForPeriod,
  rateOn,
  todayIst,
} from './schedule';
import {
  type ClaimDoc,
  collections,
  type PaymentDoc,
  paymentView,
  slipNumber,
} from './store';
import {
  type MyPayHistoryView,
  type MyPayView,
  type PaySummary,
  slipTitle,
  slipUrl,
} from './types';

/*
 * My pay (/user?tab=pay): what a person is paid in each company, what is
 * coming to them, their claims, and payments of the last year, in the
 * companies they work in and the one they were hired through. Only their
 * own; amounts others are paid never show here. The same numbers fill the
 * payments box on Home, and /payments/history lists every payment ever made
 * to them with its payslip.
 */

const HISTORY_DAYS = 400;

/** Due payments show (and count as incoming) this many days ahead. */
const AHEAD_DAYS = 35;

/** Every payment and claim of a payment history, at most. */
const HISTORY_LIMIT = 1000;

/**
 * Incoming, pending and received (see PaySummary). `pays` must hold every
 * due payment and those paid since 1 April; `unmade` is pay with a date
 * that has no payment yet.
 */
function summaryOf(
  today: string,
  currency: string,
  pays: PaymentDoc[],
  asks: ClaimDoc[],
  unmade: Array<{ dueOn: string; amount: number; currency: string }>,
): PaySummary {
  const until = addDays(today, AHEAD_DAYS);
  const since = fyStart(today);
  const coming = [
    ...pays
      .filter((p) => p.status === 'DUE' && p.dueOn <= until)
      .map((p) => ({ dueOn: p.dueOn, amount: p.total, currency: p.currency })),
    ...unmade.filter((p) => p.dueOn <= until),
  ].filter((p) => p.currency === currency);
  const waiting = asks.filter(
    (c) => c.status === 'PENDING' && c.currency === currency,
  );
  const got = pays.filter(
    (p) =>
      p.status === 'PAID' &&
      p.currency === currency &&
      (p.paid?.on ?? p.dueOn) >= since,
  );
  const sum = (list: Array<{ amount: number }>) =>
    list.reduce((n, p) => n + p.amount, 0);
  return {
    currency,
    incoming: {
      amount: sum(coming),
      count: coming.length,
      nextOn: coming.length ? coming.map((p) => p.dueOn).sort()[0] : null,
    },
    pending: { amount: sum(waiting), count: waiting.length },
    received: {
      amount: got.reduce((n, p) => n + p.total, 0),
      count: got.length,
      since,
    },
  };
}

function myPayment(p: PaymentDoc, companyName: string) {
  // Their own payments, without the owners' working log.
  return { ...paymentView(p, new Map()), log: [], companyName };
}

export async function myPayView(userId: string): Promise<MyPayView> {
  const today = todayIst();
  const [members, hiring] = await Promise.all([
    db.companyMember.findMany({
      where: { userId, status: MEMBER_STATUS.ACTIVE },
    }) as Promise<any[]>,
    hiringCompanyOf(userId),
  ]);
  const memberOf = new Set<string>(members.map((m: any) => m.companyId));
  // The company they were hired through pays them and takes their claims,
  // also when they aren't a member of it (./hiring).
  const ids = Array.from(
    new Set([...Array.from(memberOf), ...(hiring ? [hiring.companyId] : [])]),
  );
  const companies = ids.length
    ? await db.company.findMany({ where: { id: { in: ids } } })
    : [];
  const work = (companies as any[])
    .filter((c) => !c.isPersonal)
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const names = new Map<string, string>(work.map((c) => [c.id, c.name]));
  const workIds = work.map((c) => c.id as string);

  const { profiles, payments, claims, banks } = await collections();
  const since = addDays(today, -HISTORY_DAYS);
  const [mine, pays, asks, bank] = await Promise.all([
    profiles.find({ userId, companyId: { $in: workIds } }).toArray(),
    payments
      .find({
        userId,
        companyId: { $in: workIds },
        $or: [{ status: 'DUE' }, { dueOn: { $gte: since } }],
      })
      .sort({ dueOn: -1 })
      .limit(300)
      .toArray(),
    claims
      .find({ userId, companyId: { $in: workIds } })
      .sort({ createdAt: -1 })
      .limit(100)
      .toArray(),
    banks.findOne({ _id: userId }),
  ]);
  const byCompany = new Map(mine.map((p) => [p.companyId, p]));
  const claimPayments = await paymentsOf(asks);
  // Pay with a date that the daily job has not made a payment for yet.
  const unmade: Array<{ dueOn: string; amount: number; currency: string }> = [];
  const companyRows = work.map((c) => {
    const profile = byCompany.get(c.id);
    let pay: MyPayView['companies'][number]['pay'] = null;
    if (profile?.paid && profile.rates.length) {
      const period = nextPeriod(profile, today);
      // The payment of that pay date, whatever became of it.
      const made = period
        ? pays.find((p) => p.key === `pay:${userId}:${period.start}`)
        : undefined;
      const amount = period
        ? made?.status === 'DUE'
          ? made.total
          : payForPeriod(profile, period).amount
        : 0;
      if (period && !made)
        unmade.push({
          dueOn: period.dueOn,
          amount,
          currency: profile.currency,
        });
      pay = {
        amount: rateOn(profile.rates, today),
        currency: profile.currency,
        cycle: profile.cycle,
        payDay: profile.payDay,
        next: period ? { dueOn: period.dueOn, amount } : null,
      };
    }
    return {
      companyId: c.id,
      companyName: c.name,
      member: memberOf.has(c.id),
      hiring: hiring?.companyId === c.id,
      pay,
    };
  });
  // The numbers are in the currency they are paid in; rupees otherwise.
  const currency =
    mine.find((p) => p.paid && p.rates.length)?.currency ?? 'INR';

  return {
    today,
    summary: summaryOf(today, currency, pays, asks, unmade),
    companies: companyRows,
    bank: bankView(bank),
    claims: asks.map((c) => ({
      ...claimView(c, claimPayments),
      companyName: names.get(c.companyId) ?? '',
    })),
    payments: pays
      // Due ones only once they are close; paid ones as they were.
      .filter(
        (p) => p.status !== 'DUE' || p.dueOn <= addDays(today, AHEAD_DAYS),
      )
      .map((p) => myPayment(p, names.get(p.companyId) ?? '')),
  };
}

/**
 * Payment history (/payments/history): every payment ever made to the
 * person, in any company they were paid by, with their claims. Those still
 * to be paid come first, then the paid ones, newest first.
 */
export async function myPayHistory(userId: string): Promise<MyPayHistoryView> {
  const [view, { payments, claims }] = await Promise.all([
    myPayView(userId),
    collections(),
  ]);
  const until = addDays(view.today, AHEAD_DAYS);
  const [pays, asks] = await Promise.all([
    payments
      .find({
        userId,
        $or: [{ status: { $ne: 'DUE' } }, { dueOn: { $lte: until } }],
      })
      .sort({ dueOn: -1 })
      .limit(HISTORY_LIMIT)
      .toArray(),
    claims
      .find({ userId })
      .sort({ createdAt: -1 })
      .limit(HISTORY_LIMIT)
      .toArray(),
  ]);
  // A company they have left still shows by name on what it paid them.
  const ids = Array.from(
    new Set([...pays, ...asks].map((d) => d.companyId).filter(Boolean)),
  );
  const companies = ids.length
    ? await db.company.findMany({ where: { id: { in: ids } } })
    : [];
  const names = new Map<string, string>(
    (companies as any[]).map((c) => [c.id, c.name]),
  );
  const claimPayments = await paymentsOf(asks);
  const when = (p: PaymentDoc) => p.paid?.on ?? p.dueOn;
  const due = pays
    .filter((p) => p.status === 'DUE')
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  const done = pays
    .filter((p) => p.status !== 'DUE')
    .sort((a, b) => when(b).localeCompare(when(a)));

  return {
    today: view.today,
    summary: view.summary,
    companies: view.companies.map(({ companyId, companyName, hiring }) => ({
      companyId,
      companyName,
      hiring,
    })),
    payments: [...due, ...done].map((p) =>
      myPayment(p, names.get(p.companyId) ?? ''),
    ),
    claims: asks.map((c) => ({
      ...claimView(c, claimPayments),
      companyName: names.get(c.companyId) ?? '',
    })),
    bank: view.bank,
  };
}

/** Someone's payslips and receipts in one company, newest first. */
export async function personSlips(companyId: string, userId: string) {
  const { payments } = await collections();
  const paid = await payments
    .find({ companyId, userId, status: 'PAID' })
    .sort({ 'paid.on': -1 })
    .limit(120)
    .toArray();
  return paid.map((p) => ({
    id: p._id.toString(),
    title: slipTitle(p.kind),
    label: p.label,
    number: p.slip?.number ?? slipNumber(p),
    paidOn: p.paid?.on ?? p.dueOn,
    total: p.total,
    currency: p.currency,
    pdfUrl: slipUrl(p._id.toString()),
  }));
}
