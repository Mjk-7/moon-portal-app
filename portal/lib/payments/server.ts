import { randomUUID } from 'crypto';
import { ObjectId } from 'mongodb';

import { assertOpen } from '@/lib/budget/locks';
import { db } from '@/lib/mongodb/db-client';
import type { SessionUser } from '@/lib/permissions/server';
import { requireCompanyPermission } from '@/lib/workspace/server';
import { ONBOARDING_STEP } from '@/models/onboarding';

import { banksFor } from './bank';
import { companyClaims } from './claims';
import { notifyPaid, syncMondayTask, syncMondayTasks } from './followUps';
import { saveHiringCompany } from './hiring';
import {
  addDays,
  clampPayDay,
  isDay,
  longDay,
  mondayOnOrAfter,
  nextPeriod,
  payForPeriod,
  periodLabel,
  periodsBetween,
  rateOn,
  shortDay,
  todayIst,
} from './schedule';
import { issueSlip } from './slip';
import {
  asAmount,
  asText,
  avatarsFor,
  collections,
  companyOwners,
  companyPeople,
  logEntry,
  mondayTaskUser,
  nowIso,
  type PaymentDoc,
  PaymentError,
  paymentView,
  type Person,
  type ProfileDoc,
  totalOf,
} from './store';
import {
  CYCLE_LABEL,
  CYCLE_PER,
  formatAmount,
  LINE_KINDS,
  LINE_LABEL,
  LINE_SIGN,
  type LineKind,
  type LogEntry,
  METHOD_LABEL,
  MONDAY_KINDS,
  PAY_CYCLES,
  PAY_METHODS,
  type PayCycle,
  type PaymentLine,
  type PaymentsView,
  type PayMethod,
  type PaySetupView,
  type PersonPayView,
  signedAmount,
} from './types';

export { PaymentError };

/*
 * Payments are made when the Payments tab is opened (and by the daily
 * payments job), for pay dates up to AHEAD_DAYS away, from the day pay was
 * set up (trackFrom). A due payment follows the set-up when it changes; a
 * paid or skipped one stays as it was.
 */

export const AHEAD_DAYS = 35;
/** Trial pay decided this long ago or less still shows up to be paid. */
const TRIAL_RECENT_DAYS = 21;
const HISTORY_DAYS = 400;

/* --------------------------------- access --------------------------------- */

/** The signed-in person, if they hold `permission` in the company. */
export async function requirePayments(
  companyId: string | null | undefined,
  permission: 'payments:read' | 'payments:edit',
) {
  // Personal spaces don't grant payments, so they are refused here too.
  const guard = await requireCompanyPermission(companyId, permission);
  if (guard.response) return { response: guard.response, actor: null };
  return { response: null, actor: guard.user as SessionUser };
}

async function canEdit(actor: SessionUser, companyId: string) {
  const guard = await requireCompanyPermission(companyId, 'payments:edit');
  return !guard.response && !!actor;
}

/* ------------------------------ making payments --------------------------- */

/**
 * Makes the due payments for every Paid person's pay dates up to AHEAD_DAYS
 * ahead, and brings due ones in line with any change to their set-up.
 */
async function syncSalaries(companyId: string, people: Person[]) {
  const { profiles, payments } = await collections();
  const today = todayIst();
  const until = addDays(today, AHEAD_DAYS);
  const list = await profiles.find({ companyId }).toArray();
  const names = new Map(people.map((p) => [p.userId, p.name]));

  const due = await payments
    .find({ companyId, kind: 'SALARY', status: 'DUE' })
    .toArray();
  const wanted = new Set<string>();
  const at = nowIso();

  for (const profile of list) {
    if (!profile.paid || !profile.rates.length) continue;
    const name = names.get(profile.userId);
    // Someone who left the company keeps what is already made, nothing new.
    if (!name) {
      for (const d of due) if (d.userId === profile.userId) wanted.add(d.key);
      continue;
    }
    const periods = periodsBetween(profile, profile.trackFrom, until);
    for (const p of periods) {
      const key = `pay:${profile.userId}:${p.start}`;
      wanted.add(key);
      const pay = payForPeriod(profile, p);
      const existing = due.find((d) => d.key === key);
      const label = periodLabel(profile.cycle, p);
      if (existing) {
        if (
          existing.base !== pay.amount ||
          existing.dueOn !== p.dueOn ||
          existing.baseNote !== pay.note ||
          existing.label !== label ||
          existing.periodEnd !== p.end
        ) {
          await payments.updateOne(
            { _id: existing._id, status: 'DUE' },
            {
              $set: {
                base: pay.amount,
                baseNote: pay.note,
                dueOn: p.dueOn,
                label,
                periodEnd: p.end,
                total: totalOf(pay.amount, existing.lines),
                updatedAt: at,
              },
            },
          );
        }
        continue;
      }
      await payments.updateOne(
        { companyId, key },
        {
          $setOnInsert: {
            companyId,
            key,
            kind: 'SALARY',
            userId: profile.userId,
            name,
            label,
            periodStart: p.start,
            periodEnd: p.end,
            dueOn: p.dueOn,
            currency: profile.currency,
            base: pay.amount,
            baseNote: pay.note,
            lines: [],
            total: pay.amount,
            status: 'DUE',
            paid: null,
            skipped: null,
            log: [
              {
                at,
                byUserId: null,
                byName: null,
                text: 'Made from the pay set-up',
              },
            ],
            createdAt: at,
            updatedAt: at,
          } satisfies Omit<PaymentDoc, '_id'>,
        },
        { upsert: true },
      );
    }
  }

  // Due pay periods that no longer apply (made Unpaid, an earlier last day):
  // dropped, unless someone changed them, then kept at nothing.
  for (const d of due) {
    if (wanted.has(d.key)) continue;
    if (!d.lines.length)
      await payments.deleteOne({ _id: d._id, status: 'DUE' });
    else if (d.base !== 0)
      await payments.updateOne(
        { _id: d._id, status: 'DUE' },
        {
          $set: {
            base: 0,
            baseNote: 'no longer in their pay set-up',
            total: totalOf(0, d.lines),
            updatedAt: at,
          },
        },
      );
  }
}

/**
 * Pay set up from a signed offer: someone fully hired through the company,
 * with monthly pay in their offer, is Paid from their joining date without
 * an owner typing the offer in again. Only where nobody has set their pay
 * up: a set-up here (Paid or Unpaid) or pay from another company stays as
 * it is. Pay dates count from the joining date, so a pay date that passed
 * before the offer was signed is still owed.
 */
async function syncHiredSetups(companyId: string, people: Person[]) {
  const hires: any[] = await db.onboarding.findMany({
    where: { companyId, step: ONBOARDING_STEP.HIRED },
  });
  // Their latest offer here.
  const offers = new Map<string, any>();
  for (const h of hires) {
    if (!h.userId || !(h.offer?.monthlyPay > 0)) continue;
    const seen = offers.get(h.userId);
    if (!seen || String(h.createdAt ?? '') > String(seen.createdAt ?? ''))
      offers.set(h.userId, h);
  }
  if (!offers.size) return;

  const { profiles } = await collections();
  const known = await profiles
    .find({ userId: { $in: Array.from(offers.keys()) } })
    .toArray();
  const at = nowIso();
  for (const [userId, hire] of Array.from(offers)) {
    const person = people.find((p) => p.userId === userId);
    // Pay comes from the company they are hired through.
    if (!person || person.hiring?.companyId !== companyId) continue;
    if (
      known.some(
        (k) => k.userId === userId && (k.companyId === companyId || k.paid),
      )
    )
      continue;
    const amount = Math.round(hire.offer.monthlyPay);
    const currency = hire.offer.currency || 'INR';
    const startDate = isDay(hire.offer.joiningDate)
      ? hire.offer.joiningDate
      : isDay(hire.trialEndsOn)
        ? addDays(hire.trialEndsOn, 1)
        : todayIst();
    const doc: Omit<ProfileDoc, '_id'> = {
      companyId,
      userId,
      paid: true,
      cycle: 'MONTHLY',
      payDay: 1,
      startDate,
      endDate: null,
      rates: [{ amount, from: startDate }],
      currency,
      method: null,
      note: null,
      trackFrom: startDate,
      log: [
        {
          at,
          byUserId: null,
          byName: null,
          text: `Set as Paid from their signed offer: ${formatAmount(amount, currency)} ${CYCLE_PER.MONTHLY} from ${shortDay(startDate, true)}`,
        },
      ],
      createdAt: at,
      updatedAt: at,
      updatedById: hire.decision?.byUserId ?? '',
    };
    await profiles.updateOne(
      { companyId, userId },
      { $setOnInsert: doc },
      { upsert: true },
    );
  }
}

/**
 * Trial pay from onboarding: owed once a trial is decided (the full trial
 * pay when it passes, the prorated half when it is ended), paid the first
 * Monday on or after the decision.
 */
/** Makes trial pay due; returns the Mondays it touched. */
async function syncTrialPay(companyId: string) {
  const touched = new Set<string>();
  const { payments } = await collections();
  const since = addDays(todayIst(), -TRIAL_RECENT_DAYS);
  const hires = await db.onboarding.findMany({ where: { companyId } });
  const at = nowIso();
  for (const hire of hires as any[]) {
    const decision = hire.decision;
    if (!decision?.at || !(decision.trialPayDue > 0)) continue;
    const decidedOn = new Date(Date.parse(decision.at) + 5.5 * 3600000)
      .toISOString()
      .slice(0, 10);
    const key = `trial:${hire.id}`;
    const amount = Math.round(decision.trialPayDue);
    const note =
      decision.outcome === 'REJECTED' &&
      typeof decision.daysWorked === 'number' &&
      decision.trialWorkingDays
        ? `trial ended: for ${decision.daysWorked} of ${decision.trialWorkingDays} working days`
        : decision.outcome === 'ACCEPTED'
          ? decision.movedDays && decision.trialWorkingDays
            ? `trial passed: full trial pay less what monthly pay already pays for ${decision.movedDays} trial working ${decision.movedDays === 1 ? 'day' : 'days'} from ${shortDay(decision.movedFrom, true)}`
            : decision.extraDays
              ? `trial passed: full trial pay plus ${decision.extraDays} working ${decision.extraDays === 1 ? 'day' : 'days'} after it, to ${shortDay(decision.extraTo, true)}`
              : 'trial passed'
          : 'trial ended';
    // With a joining date inside the trial, monthly pay takes over from it.
    const periodEnd =
      decision.outcome === 'ACCEPTED' && decision.movedDays
        ? (decision.paidTo ?? hire.trialStartsOn ?? null)
        : (decision.outcome === 'ACCEPTED' && decision.extraTo) ||
          (hire.trialEndsOn ?? null);
    const existing = await payments.findOne({ companyId, key });
    if (existing) {
      if (existing.status === 'DUE' && existing.base !== amount) {
        touched.add(existing.dueOn);
        await payments.updateOne(
          { _id: existing._id, status: 'DUE' },
          {
            $set: {
              base: amount,
              baseNote: note,
              total: totalOf(amount, existing.lines),
              updatedAt: at,
            },
          },
        );
      }
      continue;
    }
    if (decidedOn < since) continue;
    const doc: Omit<PaymentDoc, '_id'> = {
      companyId,
      key,
      kind: 'TRIAL',
      userId: hire.userId ?? null,
      name: hire.details?.preferredName || hire.name,
      label: 'Trial pay',
      periodStart: hire.trialStartsOn ?? null,
      periodEnd,
      dueOn: mondayOnOrAfter(decidedOn),
      currency: hire.trialPay?.currency || hire.terms?.currency || 'INR',
      base: amount,
      baseNote: note,
      lines: [],
      total: amount,
      status: 'DUE',
      paid: null,
      skipped: null,
      onboardingId: hire.id,
      log: [{ at, byUserId: null, byName: null, text: 'Made from onboarding' }],
      createdAt: at,
      updatedAt: at,
    };
    const res = await payments.updateOne(
      { companyId, key },
      { $setOnInsert: doc },
      { upsert: true },
    );
    if (res.upsertedCount) touched.add(doc.dueOn);
  }
  return touched;
}

/**
 * Brings a company's payments up to date: pay set up from signed offers,
 * pay dates, trial pay and the Monday tasks. `allMondays` re-checks every Monday task from today on (the
 * daily job); otherwise only Mondays something new landed on.
 */
export async function syncCompany(
  companyId: string,
  options: { allMondays?: boolean; people?: Person[] } = {},
) {
  const people = options.people ?? (await companyPeople(companyId));
  await syncHiredSetups(companyId, people);
  await syncSalaries(companyId, people);
  const touched = await syncTrialPay(companyId);
  if (options.allMondays) await syncMondayTasks(companyId, todayIst(), people);
  else
    for (const day of Array.from(touched))
      await syncMondayTask(companyId, day, people);
  return people;
}

/* ---------------------------------- views --------------------------------- */

function setupView(p: ProfileDoc, today: string): PaySetupView {
  return {
    paid: p.paid,
    cycle: p.cycle,
    payDay: p.payDay,
    startDate: p.startDate,
    endDate: p.endDate,
    rates: p.rates,
    currency: p.currency,
    method: p.method,
    note: p.note,
    trackFrom: p.trackFrom,
    amount: rateOn(p.rates, today),
    log: [...(p.log ?? [])].reverse(),
    updatedAt: p.updatedAt ?? null,
  };
}

/** Pay found in someone's onboarding, to fill in their set-up. */
async function suggestions(companyId: string) {
  const hires = await db.onboarding.findMany({ where: { companyId } });
  const out = new Map<string, PersonPayView['suggestion']>();
  for (const h of hires as any[]) {
    if (!h.userId || h.step === 'ENDED') continue;
    if (h.offer?.monthlyPay > 0)
      out.set(h.userId, {
        amount: h.offer.monthlyPay,
        currency: h.offer.currency || 'INR',
        startDate: h.offer.joiningDate || todayIst(),
        from: 'offer',
      });
    else if (h.terms?.monthlyPay > 0 && !out.has(h.userId))
      out.set(h.userId, {
        amount: h.terms.monthlyPay,
        currency: h.terms.currency || 'INR',
        startDate: h.trialEndsOn ? addDays(h.trialEndsOn, 1) : todayIst(),
        from: 'terms',
      });
  }
  return out;
}

export async function paymentsView(
  actor: SessionUser,
  companyId: string,
): Promise<PaymentsView> {
  const today = todayIst();
  const people = await syncCompany(companyId);

  const { profiles, payments, settings } = await collections();
  const [list, upcomingDocs, historyDocs, hints, owners, taskUser, saved] =
    await Promise.all([
      profiles.find({ companyId }).toArray(),
      payments
        .find({
          companyId,
          status: 'DUE',
          dueOn: { $lte: addDays(today, AHEAD_DAYS) },
        })
        .sort({ dueOn: 1, name: 1 })
        .toArray(),
      payments
        .find({
          companyId,
          status: { $in: ['PAID', 'SKIPPED'] },
          dueOn: { $gte: addDays(today, -HISTORY_DAYS) },
        })
        .sort({ dueOn: -1, name: 1 })
        .limit(500)
        .toArray(),
      suggestions(companyId),
      companyOwners(companyId, people),
      mondayTaskUser(companyId, people),
      settings.findOne({ _id: companyId }),
    ]);
  const byUser = new Map(list.map((p) => [p.userId, p]));
  const avatars = await avatarsFor([
    ...upcomingDocs.map((d) => d.userId ?? ''),
    ...historyDocs.map((d) => d.userId ?? ''),
  ]);
  for (const p of people) avatars.set(p.userId, p.avatar);
  const [claims, banks] = await Promise.all([
    companyClaims(companyId, avatars),
    banksFor(people.map((p) => p.userId)),
  ]);
  const dueByKey = new Map(upcomingDocs.map((d) => [d.key, d]));
  // The names of the companies people were hired through.
  const hiringIds = Array.from(
    new Set(people.map((p) => p.hiring?.companyId).filter(Boolean)),
  ) as string[];
  const hiringCompanies: any[] = hiringIds.length
    ? await db.company.findMany({ where: { id: { in: hiringIds } } })
    : [];
  const companyNames = new Map<string, string>(
    hiringCompanies.map((c) => [c.id, c.name]),
  );

  const peopleView: PersonPayView[] = people.map((p) => {
    const profile = byUser.get(p.userId);
    let next: PersonPayView['next'] = null;
    if (profile?.paid && profile.rates.length) {
      const period = nextPeriod(profile, today);
      if (period) {
        const made = dueByKey.get(`pay:${p.userId}:${period.start}`);
        next = {
          dueOn: period.dueOn,
          amount: made ? made.total : payForPeriod(profile, period).amount,
          currency: profile.currency,
        };
      }
    }
    return {
      ...p,
      hiring: p.hiring
        ? {
            ...p.hiring,
            companyName: companyNames.get(p.hiring.companyId) ?? '',
          }
        : null,
      setup: profile ? setupView(profile, today) : null,
      next,
      suggestion: profile?.paid ? null : (hints.get(p.userId) ?? null),
      bank: banks.get(p.userId) ?? null,
    };
  });

  return {
    today,
    companyId,
    canEdit: await canEdit(actor, companyId),
    people: peopleView,
    claims,
    owners: owners.map((o) => ({ userId: o.userId, name: o.name })),
    mondayTaskUserId: taskUser?.userId ?? null,
    mondayTaskPicked: !!saved?.mondayTaskUserId,
    upcoming: upcomingDocs.map((d) => paymentView(d, avatars)),
    history: historyDocs.map((d) => paymentView(d, avatars)),
  };
}

/** Picks who gets the Monday payments task (`userId: null` for the first owner). */
export async function saveSettings(
  companyId: string,
  body: Record<string, unknown>,
) {
  const userId = body.mondayTaskUserId
    ? asText(body.mondayTaskUserId, 64)
    : null;
  const people = await companyPeople(companyId);
  // The task lives in the company, so it goes to one of its members.
  if (userId && !people.some((p) => p.userId === userId && p.member))
    throw new PaymentError(400, 'Pick someone in the company.');
  const { settings } = await collections();
  await settings.updateOne(
    { _id: companyId },
    { $set: { mondayTaskUserId: userId, updatedAt: nowIso() } },
    { upsert: true },
  );
  // Open Monday tasks move to them.
  await syncMondayTasks(companyId, todayIst(), people);
}

/* ----------------------------- hiring company ----------------------------- */

/**
 * Picks the company someone was hired through (./hiring): `{ userId,
 * hiringCompanyId }`. Whoever picks it must manage payments in that company
 * too. Their pay set-up stays where it is: the owner sets pay up in the new
 * company, and new agreements are usually sent from it.
 */
export async function saveHiring(
  actor: SessionUser,
  companyId: string,
  body: Record<string, unknown>,
) {
  const userId = asText(body.userId, 64);
  const target = asText(body.hiringCompanyId, 64);
  if (!userId || !target)
    throw new PaymentError(400, 'Pick a person and a company.');
  const people = await companyPeople(companyId);
  const person = people.find((p) => p.userId === userId);
  if (!person) throw new PaymentError(404, 'They are not in this company.');
  if (person.hiring?.companyId === target) return;
  const ids = [target, person.hiring?.companyId].filter(Boolean) as string[];
  const companies: any[] = await db.company.findMany({
    where: { id: { in: ids } },
  });
  const company = companies.find((c) => c.id === target);
  if (!company || company.isPersonal)
    throw new PaymentError(404, 'Company not found.');
  if (target !== companyId) {
    const guard = await requireCompanyPermission(target, 'payments:edit');
    if (guard.response)
      throw new PaymentError(
        403,
        `Only someone who manages payments in ${company.name} can hire them through it.`,
      );
  }
  const was = companies.find((c) => c.id === person.hiring?.companyId)?.name;
  await saveHiringCompany(
    userId,
    target,
    actor,
    `Hiring company set to ${company.name}${was ? `, was ${was}` : ''}`,
  );
}

/* --------------------------------- set-up --------------------------------- */

/**
 * Saves someone's pay set-up. `effectiveFrom` dates a new amount: pay
 * periods before it keep the old one. Body:
 * `{ userId, paid, amount?, cycle?, payDay?, startDate?, endDate?, method?,
 *    note?, effectiveFrom? }`.
 */
export async function saveSetup(
  actor: SessionUser,
  companyId: string,
  body: Record<string, unknown>,
) {
  const userId = asText(body.userId, 64);
  if (!userId) throw new PaymentError(400, 'Pick a person.');
  const people = await companyPeople(companyId);
  const person = people.find((p) => p.userId === userId);
  if (!person) throw new PaymentError(404, 'They are not in this company.');

  const { profiles } = await collections();
  const existing = await profiles.findOne({ companyId, userId });
  const today = todayIst();
  const paid = body.paid === true;
  const log: LogEntry[] = [];

  if (!paid) {
    if (!existing) {
      // Unpaid is the default: nothing to keep, but note the choice.
      await profiles.insertOne({
        _id: new ObjectId(),
        companyId,
        userId,
        paid: false,
        cycle: 'MONTHLY',
        payDay: 1,
        startDate: today,
        endDate: null,
        rates: [],
        currency: 'INR',
        method: null,
        note: asText(body.note),
        trackFrom: today,
        log: [logEntry(actor, 'Set as Unpaid')],
        createdAt: nowIso(),
        updatedAt: nowIso(),
        updatedById: actor.id,
      });
    } else if (existing.paid) {
      await profiles.updateOne(
        { _id: existing._id },
        {
          $set: { paid: false, updatedAt: nowIso(), updatedById: actor.id },
          $push: { log: logEntry(actor, 'Set as Unpaid: no more pay dates') },
        },
      );
    }
    return;
  }

  const amount = asAmount(body.amount);
  if (amount === null || amount <= 0)
    throw new PaymentError(400, 'Enter how much they are paid.');
  const cycle = PAY_CYCLES.includes(body.cycle as PayCycle)
    ? (body.cycle as PayCycle)
    : 'MONTHLY';
  const payDay = clampPayDay(body.payDay ?? 1);
  const startDate = isDay(body.startDate) ? body.startDate : today;
  const endDate = isDay(body.endDate) ? body.endDate : null;
  if (endDate && endDate < startDate)
    throw new PaymentError(400, 'The last day is before the first day.');
  const method = PAY_METHODS.includes(body.method as PayMethod)
    ? (body.method as PayMethod)
    : null;
  const note = asText(body.note);
  const currency = 'INR';
  const money = (n: number) => formatAmount(n, currency);

  if (!existing || !existing.rates.length) {
    const rates = [{ amount, from: startDate }];
    log.push(
      logEntry(
        actor,
        `Set as Paid: ${money(amount)} ${CYCLE_PER[cycle]} from ${shortDay(startDate, true)}`,
      ),
    );
    const doc = {
      paid: true,
      cycle,
      payDay,
      startDate,
      endDate,
      rates,
      currency,
      method,
      note,
      // Pay dates are listed from today, so earlier months already paid
      // by hand don't show up as owed.
      trackFrom:
        existing?.trackFrom && existing.paid ? existing.trackFrom : today,
      updatedAt: nowIso(),
      updatedById: actor.id,
    };
    if (existing)
      await profiles.updateOne(
        { _id: existing._id },
        { $set: doc, $push: { log: { $each: log } } },
      );
    else
      await profiles.insertOne({
        _id: new ObjectId(),
        companyId,
        userId,
        ...doc,
        log,
        createdAt: nowIso(),
      });
    return;
  }

  // An existing set-up: note each change.
  let rates = [...existing.rates];
  const current = rateOn(rates, today);
  if (amount !== current) {
    const from = isDay(body.effectiveFrom) ? body.effectiveFrom : today;
    rates = rates.filter((r) => r.from < from);
    rates.push({ amount, from });
    rates.sort((a, b) => a.from.localeCompare(b.from));
    log.push(
      logEntry(
        actor,
        `Pay changed from ${money(current)} to ${money(amount)} ${CYCLE_PER[cycle]}, from ${shortDay(from, true)}`,
      ),
    );
  }
  // The first rate always starts with their first day.
  if (rates[0] && rates[0].from !== startDate && rates[0].from > startDate)
    rates[0] = { ...rates[0], from: startDate };
  if (!existing.paid) log.push(logEntry(actor, 'Set as Paid again'));
  if (cycle !== existing.cycle)
    log.push(logEntry(actor, `Now paid ${CYCLE_LABEL[cycle].toLowerCase()}`));
  if (cycle === 'MONTHLY' && payDay !== existing.payDay)
    log.push(logEntry(actor, `Pay day moved to the ${payDay}`));
  if (startDate !== existing.startDate)
    log.push(logEntry(actor, `First day set to ${shortDay(startDate, true)}`));
  if (endDate !== existing.endDate)
    log.push(
      logEntry(
        actor,
        endDate
          ? `Last paid day set to ${shortDay(endDate, true)}`
          : 'Last paid day taken off',
      ),
    );
  if (method !== existing.method)
    log.push(
      logEntry(actor, `Paid by ${method ? METHOD_LABEL[method] : 'not set'}`),
    );

  await profiles.updateOne(
    { _id: existing._id },
    {
      $set: {
        paid: true,
        cycle,
        payDay,
        startDate,
        endDate,
        rates,
        method,
        note,
        trackFrom: existing.paid ? existing.trackFrom : today,
        updatedAt: nowIso(),
        updatedById: actor.id,
      },
      ...(log.length ? { $push: { log: { $each: log } } } : {}),
    },
  );
}

/* --------------------------------- actions -------------------------------- */

async function loadPayment(companyId: string, paymentId: string) {
  if (!ObjectId.isValid(paymentId))
    throw new PaymentError(404, 'Payment not found.');
  const { payments } = await collections();
  const doc = await payments.findOne({
    _id: new ObjectId(paymentId),
    companyId,
  });
  if (!doc) throw new PaymentError(404, 'Payment not found.');
  return doc;
}

export async function companyOfPayment(paymentId: string) {
  if (!ObjectId.isValid(paymentId)) return null;
  const { payments } = await collections();
  const doc = await payments.findOne(
    { _id: new ObjectId(paymentId) },
    { projection: { companyId: 1 } },
  );
  return doc?.companyId ?? null;
}

function paidFields(actor: SessionUser, body: Record<string, unknown>) {
  const method = PAY_METHODS.includes(body.method as PayMethod)
    ? (body.method as PayMethod)
    : null;
  const on = isDay(body.paidOn) ? body.paidOn : todayIst();
  if (on > todayIst())
    throw new PaymentError(400, 'The day it was paid can’t be in the future.');
  return {
    on,
    method,
    reference: asText(body.reference, 120),
    byUserId: actor.id,
    byName: actor.name ?? null,
    at: nowIso(),
  };
}

const paidText = (
  p: ReturnType<typeof paidFields>,
  total: number,
  currency: string,
) =>
  `Marked paid: ${formatAmount(total, currency)}${p.method ? ` by ${METHOD_LABEL[p.method]}` : ''}${p.reference ? ` (ref ${p.reference})` : ''} on ${longDay(p.on)}`;

/**
 * One change to one payment. `action` is one of:
 *   pay       { method?, reference?, paidOn? }
 *   unpay     back to due (a mistake)
 *   skip      { reason }: not paid this time
 *   unskip
 *   addLine   { kind, amount, reason }: a bonus, deduction, offset…
 *   removeLine { lineId }
 */
export async function changePayment(
  actor: SessionUser,
  companyId: string,
  paymentId: string,
  body: Record<string, unknown>,
) {
  const { payments } = await collections();
  const doc = await loadPayment(companyId, paymentId);
  const at = nowIso();
  const money = (n: number) => formatAmount(n, doc.currency);
  const action = body.action;
  let paidNow = false;

  if (action === 'pay') {
    if (doc.status !== 'DUE')
      throw new PaymentError(409, 'This payment is not due.');
    const paid = paidFields(actor, body);
    // A closed month in the Budget keeps its numbers.
    await assertOpen(companyId, paid.on);
    const res = await payments.updateOne(
      { _id: doc._id, status: 'DUE' },
      {
        $set: { status: 'PAID', paid, updatedAt: at },
        $push: {
          log: logEntry(actor, paidText(paid, doc.total, doc.currency)),
        },
      },
    );
    paidNow = res.modifiedCount > 0;
  } else if (action === 'unpay') {
    if (doc.status !== 'PAID')
      throw new PaymentError(409, 'This payment is not marked paid.');
    await assertOpen(companyId, doc.paid?.on ?? '');
    await payments.updateOne(
      { _id: doc._id, status: 'PAID' },
      {
        $set: { status: 'DUE', paid: null, slip: null, updatedAt: at },
        $push: { log: logEntry(actor, 'Marked not paid yet') },
      },
    );
  } else if (action === 'skip') {
    if (doc.status !== 'DUE')
      throw new PaymentError(409, 'This payment is not due.');
    const reason = asText(body.reason, 300);
    if (!reason) throw new PaymentError(400, 'Say why it is skipped.');
    await payments.updateOne(
      { _id: doc._id, status: 'DUE' },
      {
        $set: {
          status: 'SKIPPED',
          skipped: {
            reason,
            byUserId: actor.id,
            byName: actor.name ?? null,
            at,
          },
          updatedAt: at,
        },
        $push: { log: logEntry(actor, `Skipped: ${reason}`) },
      },
    );
  } else if (action === 'unskip') {
    if (doc.status !== 'SKIPPED')
      throw new PaymentError(409, 'This payment is not skipped.');
    await payments.updateOne(
      { _id: doc._id, status: 'SKIPPED' },
      {
        $set: { status: 'DUE', skipped: null, updatedAt: at },
        $push: { log: logEntry(actor, 'Back to due') },
      },
    );
  } else if (action === 'addLine') {
    if (doc.status !== 'DUE')
      throw new PaymentError(409, 'Only a payment not paid yet can change.');
    const kind = LINE_KINDS.includes(body.kind as LineKind)
      ? (body.kind as LineKind)
      : null;
    if (!kind) throw new PaymentError(400, 'Pick what kind of change it is.');
    const raw = Math.round(Number(body.amount));
    if (!Number.isFinite(raw) || raw === 0 || Math.abs(raw) > 100_000_000)
      throw new PaymentError(400, 'Enter the amount.');
    const sign = LINE_SIGN[kind];
    const amount = sign === 0 ? raw : sign * Math.abs(raw);
    const reason = asText(body.reason, 300);
    if (!reason) throw new PaymentError(400, 'Add a short reason.');
    const line: PaymentLine = {
      id: randomUUID(),
      kind,
      amount,
      reason,
      byUserId: actor.id,
      at,
    };
    const lines = [...doc.lines, line];
    const total = totalOf(doc.base, lines);
    if (total < 0)
      throw new PaymentError(400, `That takes the payment below ${money(0)}.`);
    await payments.updateOne(
      { _id: doc._id, status: 'DUE' },
      {
        $set: { lines, total, updatedAt: at },
        $push: {
          log: logEntry(
            actor,
            `${LINE_LABEL[kind]} ${signedAmount(amount, doc.currency)}: ${reason}`,
          ),
        },
      },
    );
  } else if (action === 'removeLine') {
    if (doc.status !== 'DUE')
      throw new PaymentError(409, 'Only a payment not paid yet can change.');
    const line = doc.lines.find((l) => l.id === body.lineId);
    if (!line) throw new PaymentError(404, 'That change is already gone.');
    const lines = doc.lines.filter((l) => l.id !== line.id);
    const total = totalOf(doc.base, lines);
    await payments.updateOne(
      { _id: doc._id, status: 'DUE' },
      {
        $set: { lines, total, updatedAt: at },
        $push: {
          log: logEntry(
            actor,
            `Took off ${LINE_LABEL[line.kind].toLowerCase()} ${signedAmount(line.amount, doc.currency)}`,
          ),
        },
      },
    );
  } else {
    throw new PaymentError(400, 'Unknown change.');
  }

  if (MONDAY_KINDS.includes(doc.kind))
    await syncMondayTask(companyId, doc.dueOn);
  if (paidNow) {
    await issueSlip(doc);
    await notifyPaid(doc);
  }
}

/** Marks every due payment of one pay date paid. Returns how many. */
export async function payAll(
  actor: SessionUser,
  companyId: string,
  body: Record<string, unknown>,
) {
  if (!isDay(body.dueOn)) throw new PaymentError(400, 'Pick a pay date.');
  const { payments } = await collections();
  const due = await payments
    .find({ companyId, status: 'DUE', dueOn: body.dueOn })
    .toArray();
  if (!due.length) throw new PaymentError(409, 'Nothing is due that day.');
  const paid = paidFields(actor, body);
  await assertOpen(companyId, paid.on);
  let count = 0;
  for (const d of due) {
    const res = await payments.updateOne(
      { _id: d._id, status: 'DUE' },
      {
        $set: { status: 'PAID', paid, updatedAt: paid.at },
        $push: { log: logEntry(actor, paidText(paid, d.total, d.currency)) },
      },
    );
    count += res.modifiedCount;
    if (res.modifiedCount) {
      await issueSlip(d);
      await notifyPaid(d);
    }
  }
  if (due.some((d) => MONDAY_KINDS.includes(d.kind)))
    await syncMondayTask(companyId, body.dueOn);
  return count;
}

/** Turns a thrown error into a response body and status. */
export function paymentFailure(e: unknown) {
  if (e instanceof PaymentError) return { status: e.status, error: e.message };
  console.error('Payments', e);
  return { status: 500, error: 'Something went wrong with payments.' };
}
