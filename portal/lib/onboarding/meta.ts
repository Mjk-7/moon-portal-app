/*
 * Onboarding rules and labels shared by the admin screens, the hire's /join
 * page, the API and the Claude tools. Client-safe: no database here.
 */
import {
  HIRE_TYPE,
  ONBOARDING_DOC_KIND,
  ONBOARDING_STEP,
  type TrialPay,
} from '@/models/onboarding';

/** Trial length by hire type. Interns get two weeks, full-time hires one. */
export const TRIAL_DAYS: Record<HIRE_TYPE, number> = {
  [HIRE_TYPE.INTERN]: 14,
  [HIRE_TYPE.FULL_TIME]: 7,
};

export const HIRE_TYPE_LABEL: Record<HIRE_TYPE, string> = {
  [HIRE_TYPE.INTERN]: 'Intern',
  [HIRE_TYPE.FULL_TIME]: 'Full-time',
};

/** The built-in documents signed before access, in signing order. */
export const AGREEMENT_DOCS = [
  ONBOARDING_DOC_KIND.TRIAL_POLICY,
  ONBOARDING_DOC_KIND.NDA,
];
/**
 * Every kind signed before access: the built-in ones and the company's own
 * documents. Which of them a hire gets is picked per hire.
 */
export const AGREEMENT_ROUND = [...AGREEMENT_DOCS, ONBOARDING_DOC_KIND.CUSTOM];
/** The built-in documents a company can reword. */
export const BUILT_IN_DOCS = [
  ONBOARDING_DOC_KIND.TRIAL_POLICY,
  ONBOARDING_DOC_KIND.NDA,
  ONBOARDING_DOC_KIND.OFFER_LETTER,
  ONBOARDING_DOC_KIND.WORK_AGREEMENT,
];

/**
 * How a document is picked for a hire: a built-in kind ("NDA") or one of
 * the company's own documents ("custom:<template id>").
 */
export const docKey = (t: { kind: ONBOARDING_DOC_KIND; id?: string | null }) =>
  t.kind === ONBOARDING_DOC_KIND.CUSTOM ? `custom:${t.id}` : t.kind;

/** "Trial Policy, NDA and House Rules". */
export const listTitles = (titles: string[]) =>
  titles.length <= 1
    ? (titles[0] ?? '')
    : `${titles.slice(0, -1).join(', ')} and ${titles[titles.length - 1]}`;
export const OFFER_DOCS = [
  ONBOARDING_DOC_KIND.OFFER_LETTER,
  ONBOARDING_DOC_KIND.WORK_AGREEMENT,
];

export const DOC_LABEL: Record<ONBOARDING_DOC_KIND, string> = {
  [ONBOARDING_DOC_KIND.TRIAL_POLICY]: 'Trial Policy',
  [ONBOARDING_DOC_KIND.NDA]: 'Non-Disclosure Agreement',
  [ONBOARDING_DOC_KIND.OFFER_LETTER]: 'Offer Letter',
  [ONBOARDING_DOC_KIND.WORK_AGREEMENT]: 'Work Agreement',
  [ONBOARDING_DOC_KIND.CUSTOM]: 'Document',
};

/** The steps a hire moves through, as the stepper shows them. */
export const STEPS: Array<{
  step: ONBOARDING_STEP;
  label: string;
  icon: string;
  /** What the hire does at this step, for the stepper's hint. */
  hint: string;
}> = [
  {
    step: ONBOARDING_STEP.DETAILS,
    label: 'Details',
    icon: 'badge',
    hint: 'Fills in their details and photo',
  },
  {
    step: ONBOARDING_STEP.AGREEMENTS,
    label: 'Agreements',
    icon: 'signature',
    hint: 'Signs their agreements, if any',
  },
  {
    step: ONBOARDING_STEP.TRIAL,
    label: 'Trial',
    icon: 'hourglass_top',
    hint: 'Works in the portal on trial',
  },
  {
    step: ONBOARDING_STEP.OFFER,
    label: 'Offer',
    icon: 'contract',
    hint: 'Signs the offer letter',
  },
  {
    step: ONBOARDING_STEP.HIRED,
    label: 'Hired',
    icon: 'verified',
    hint: 'Full member',
  },
];

export const STEP_LABEL: Record<ONBOARDING_STEP, string> = {
  [ONBOARDING_STEP.DETAILS]: 'Details',
  [ONBOARDING_STEP.AGREEMENTS]: 'Agreements',
  [ONBOARDING_STEP.TRIAL]: 'Trial',
  [ONBOARDING_STEP.OFFER]: 'Offer',
  [ONBOARDING_STEP.HIRED]: 'Hired',
  [ONBOARDING_STEP.ENDED]: 'Ended',
};

export const stepIndex = (step: ONBOARDING_STEP) =>
  STEPS.findIndex((s) => s.step === step);

export const isOnboardingStep = (value: unknown): value is ONBOARDING_STEP =>
  Object.values(ONBOARDING_STEP).includes(value as ONBOARDING_STEP);

export const isHireType = (value: unknown): value is HIRE_TYPE =>
  Object.values(HIRE_TYPE).includes(value as HIRE_TYPE);

/* ---------------------------------- money --------------------------------- */

export const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD'];

/**
 * The trial payment, counting a month as four weeks: a 2-week trial is half
 * the monthly pay and a 1-week trial a quarter of it (₹20,000 a month gives
 * ₹10,000 and ₹5,000). Half of that is paid when the trial ends.
 */
export function trialPayFor(
  monthlyPay: number,
  hireType: HIRE_TYPE,
  currency: string,
): TrialPay {
  const days = TRIAL_DAYS[hireType];
  const full = Math.round((Math.max(0, monthlyPay) * days) / 7 / 4);
  return { days, currency, full, half: Math.round(full / 2) };
}

/** "2 weeks" or "1 week". */
export const trialLength = (hireType: HIRE_TYPE) => {
  const weeks = Math.round(TRIAL_DAYS[hireType] / 7);
  return `${weeks} ${weeks === 1 ? 'week' : 'weeks'}`;
};

export function formatMoney(amount: number, currency: string) {
  try {
    return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `${currency} ${Math.round(amount).toLocaleString()}`;
  }
}

/* ---------------------------------- dates --------------------------------- */

const DAY_MS = 86400000;

/** Today as YYYY-MM-DD in India, where the team works. */
export const todayIst = () =>
  new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);

export const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS)
    .toISOString()
    .slice(0, 10);

export const isDay = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

/** "Mon, 3 Nov 2026" for a YYYY-MM-DD day. */
export const formatDay = (day?: string | null) => {
  if (!day || !isDay(day)) return '';
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
};

/** The trial's last day, counting the first as day 1. */
export const trialEndFor = (start: string, hireType: HIRE_TYPE) =>
  addDays(start, TRIAL_DAYS[hireType] - 1);

/** Which trial day it is (1-based), clamped to the trial. */
export function trialDay(
  startsOn: string | null | undefined,
  endsOn: string | null | undefined,
  today = todayIst(),
) {
  if (!startsOn || !endsOn) return null;
  const total =
    Math.round((Date.parse(endsOn) - Date.parse(startsOn)) / DAY_MS) + 1;
  const day =
    Math.round((Date.parse(today) - Date.parse(startsOn)) / DAY_MS) + 1;
  return { day: Math.min(Math.max(day, 0), total), total, over: day > total };
}

/** Working days (Monday to Friday) from one day to another, both counted. */
export function workingDaysBetween(from: string, to: string) {
  let count = 0;
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
    if (weekday !== 0 && weekday !== 6) count++;
  }
  return count;
}

/** What a hire is owed when their trial is ended, and how it was worked out. */
export interface EndedTrialPay {
  /** Working days they worked, up to the day before the trial was ended. */
  daysWorked: number;
  /** Working days in the whole trial. */
  trialWorkingDays: number;
  /** Half the trial pay, for the working days they worked. */
  amount: number;
  currency: string;
}

/**
 * The Trial Policy's pay when a trial is ended: half the trial pay, for the
 * working days worked. A 2-week trial has 10 working days, so at ₹15,000 a
 * month (₹7,500 for the trial, ₹3,750 if it ends) each working day is worth
 * ₹375, and a trial ended after 3 working days pays ₹1,125.
 *
 * Days worked run from the first trial day to the day before it was ended
 * (their access closes that day), unless the person deciding gives the
 * number themselves.
 */
export function endedTrialPay(
  pay: TrialPay,
  startsOn: string | null | undefined,
  endsOn: string | null | undefined,
  endedOn = todayIst(),
  daysWorked?: number | null,
): EndedTrialPay {
  const total =
    startsOn && endsOn ? Math.max(1, workingDaysBetween(startsOn, endsOn)) : 1;
  let worked: number;
  if (typeof daysWorked === 'number' && Number.isFinite(daysWorked))
    worked = Math.round(daysWorked);
  else if (!startsOn || !endsOn) worked = total;
  else {
    const lastDay = addDays(endedOn, -1);
    worked = workingDaysBetween(startsOn, lastDay < endsOn ? lastDay : endsOn);
  }
  worked = Math.min(Math.max(worked, 0), total);
  return {
    daysWorked: worked,
    trialWorkingDays: total,
    amount: Math.round((pay.half * worked) / total),
    currency: pay.currency,
  };
}

/** "₹1,125 for 3 of 10 working days". */
export const endedTrialPayText = (p: EndedTrialPay) =>
  `${formatMoney(p.amount, p.currency)} for ${p.daysWorked} of ${p.trialWorkingDays} working ${p.trialWorkingDays === 1 ? 'day' : 'days'}`;

/** What a confirmed trial pays, and what monthly pay already covers of it. */
export interface ConfirmedTrialPay {
  /** Paid as trial pay. */
  amount: number;
  currency: string;
  /** The whole trial's pay, before anything is taken off. */
  full: number;
  /** Working days in the whole trial. */
  trialWorkingDays: number;
  /** Trial working days before the joining date. */
  paidDays: number;
  /** Trial working days that monthly pay also pays for. */
  movedDays: number;
  /** What monthly pay pays for those days: taken off the trial pay. */
  movedAmount: number;
  /** The last trial working day before the joining date. */
  paidTo: string | null;
  /** The trial days monthly pay covers: the joining date to the last trial day. */
  movedFrom: string | null;
  movedTo: string | null;
  /** The last day of the month the trial ends in. */
  through: string | null;
  /** Trial pay plus monthly pay up to `through`. */
  totalThrough: number;
  /**
   * Working days after the trial, before the joining date, that are paid at
   * the trial's daily rate (the offer's `trialPayThrough`), and what they pay.
   */
  extraDays: number;
  extraAmount: number;
  extraFrom: string | null;
  extraTo: string | null;
  /** The day the trial pay is paid, when the offer names one. */
  payOn: string | null;
}

const monthEnd = (day: string) => {
  const [y, m] = day.split('-').map(Number);
  return `${day.slice(0, 8)}${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};

/**
 * What monthly pay comes to from `from` up to the end of the month `last` is
 * in, the way payroll counts it: each calendar month pays for the working
 * days worked out of the working days in it (payments' `payForPeriod` with
 * pay on the 1st).
 */
function monthlyPayBetween(monthlyPay: number, from: string, last: string) {
  let sum = 0;
  const stop = monthEnd(last);
  for (let first = `${from.slice(0, 8)}01`; first <= stop; ) {
    const end = monthEnd(first);
    const days = workingDaysBetween(first, end);
    const worked = workingDaysBetween(from > first ? from : first, end);
    if (days) sum += Math.round((monthlyPay * worked) / days);
    first = addDays(end, 1);
  }
  return sum;
}

/**
 * The trial pay when a trial is confirmed. Usually all of it. When the
 * joining date is set inside the trial for a clean pay cycle (say the 1st of
 * the month) and `moveDays` is on, monthly pay runs from the joining date, so
 * it already pays for the trial's working days from that date on. What it
 * pays for them comes off the trial pay, which leaves the hire with exactly
 * what a trial paid in full and monthly pay from the day after it would have
 * come to.
 *
 * A trial of 23 Nov to 6 Dec at ₹6,250, joining 1 Dec on ₹12,500 a month:
 * monthly pay from 7 Dec would be ₹10,326 for December (19 of 23 working
 * days), so the full ₹12,500 already holds ₹2,174 for 1 to 4 Dec. Trial pay
 * is ₹6,250 less ₹2,174 = ₹4,076, and ₹4,076 + ₹12,500 = ₹6,250 + ₹10,326.
 *
 * `monthlyPay` is the offer's; without it the trial's own monthly rate is used.
 *
 * When the joining date is after the trial and the hire keeps working in
 * between, `extra.through` pays those working days at the trial's daily
 * rate, on top of the full trial pay. A trial of 14 to 27 Dec at ₹5,000
 * (₹500 a working day), paid through 30 Dec and joining 1 Jan: ₹5,000 plus
 * ₹1,500 for 28 to 30 Dec = ₹6,500. `extra.payOn` is the day it is paid.
 */
export function confirmedTrialPay(
  pay: TrialPay,
  startsOn: string | null | undefined,
  endsOn: string | null | undefined,
  joiningDate: string | null | undefined,
  moveDays: boolean | null | undefined,
  monthlyPay?: number | null,
  extra?: { through?: string | null; payOn?: string | null } | null,
): ConfirmedTrialPay {
  const total =
    startsOn && endsOn ? Math.max(1, workingDaysBetween(startsOn, endsOn)) : 1;
  const whole: ConfirmedTrialPay = {
    amount: pay.full,
    currency: pay.currency,
    full: pay.full,
    trialWorkingDays: total,
    paidDays: total,
    movedDays: 0,
    movedAmount: 0,
    paidTo: endsOn ?? null,
    movedFrom: null,
    movedTo: null,
    through: null,
    totalThrough: pay.full,
    extraDays: 0,
    extraAmount: 0,
    extraFrom: null,
    extraTo: null,
    payOn: extra?.payOn || null,
  };
  if (startsOn && endsOn && extra?.through && extra.through > endsOn) {
    // Never into the joining date: monthly pay takes over from there.
    const lastDay =
      joiningDate && joiningDate <= extra.through
        ? addDays(joiningDate, -1)
        : extra.through;
    const days = workingDaysBetween(addDays(endsOn, 1), lastDay);
    if (days) {
      const extraAmount = Math.round((pay.full * days) / total);
      let extraFrom = addDays(endsOn, 1);
      while (workingDaysBetween(extraFrom, extraFrom) === 0)
        extraFrom = addDays(extraFrom, 1);
      return {
        ...whole,
        amount: pay.full + extraAmount,
        totalThrough: pay.full + extraAmount,
        extraDays: days,
        extraAmount,
        extraFrom,
        extraTo: workingDayOnOrBefore(lastDay),
      };
    }
  }
  if (!moveDays || !startsOn || !endsOn || !joiningDate || joiningDate > endsOn)
    return whole;
  const from = joiningDate < startsOn ? startsOn : joiningDate;
  const moved = workingDaysBetween(from, endsOn);
  if (!moved) return whole;
  const rate =
    typeof monthlyPay === 'number' && monthlyPay > 0
      ? monthlyPay
      : Math.round((pay.full * 28) / Math.max(1, pay.days));
  const paidFromJoining = monthlyPayBetween(rate, from, endsOn);
  const paidAfterTrial = monthlyPayBetween(rate, addDays(endsOn, 1), endsOn);
  // Never more than the trial pay itself: it cannot go below nothing.
  const movedAmount = Math.min(pay.full, paidFromJoining - paidAfterTrial);
  const amount = pay.full - movedAmount;
  const paidDays = total - moved;
  return {
    ...whole,
    amount,
    paidDays,
    movedDays: moved,
    movedAmount,
    // Both ranges end on a working day, so a letter never names a weekend.
    paidTo: paidDays ? workingDayOnOrBefore(addDays(from, -1)) : null,
    movedFrom: from,
    movedTo: workingDayOnOrBefore(endsOn),
    through: monthEnd(endsOn),
    totalThrough: amount + paidFromJoining,
  };
}

/** The day itself when it is a working day, else the Friday before it. */
function workingDayOnOrBefore(day: string) {
  let d = day;
  while (workingDaysBetween(d, d) === 0) d = addDays(d, -1);
  return d;
}

/** Whether a joining date falls inside the trial (on or before its last day). */
export const joinsInsideTrial = (
  joiningDate: string | null | undefined,
  trialEndsOn: string | null | undefined,
) => !!joiningDate && !!trialEndsOn && joiningDate <= trialEndsOn;

const dayCount = (n: number) => `${n} working ${n === 1 ? 'day' : 'days'}`;

const dayRange = (from: string | null, to: string | null) =>
  from === to ? formatDay(from) : `${formatDay(from)} to ${formatDay(to)}`;

/** "₹4,076 (₹6,250 less ₹2,174 that monthly pay already pays for 4 trial working days from Tue, 1 Dec 2026)". */
export const confirmedTrialPayText = (p: ConfirmedTrialPay) =>
  p.movedDays
    ? `${formatMoney(p.amount, p.currency)} (${formatMoney(p.full, p.currency)} less ${formatMoney(p.movedAmount, p.currency)} that monthly pay already pays for ${p.movedDays} trial working ${p.movedDays === 1 ? 'day' : 'days'} from ${formatDay(p.movedFrom)})`
    : p.extraDays
      ? `${formatMoney(p.amount, p.currency)} (${formatMoney(p.full, p.currency)} in full plus ${formatMoney(p.extraAmount, p.currency)} for ${dayCount(p.extraDays)} after the trial, ${dayRange(p.extraFrom, p.extraTo)})`
      : `${formatMoney(p.amount, p.currency)} in full`;

/**
 * The offer letter's part on how the trial is paid ({{trialSettlement}}).
 * With a joining date inside the trial it explains the clean pay cycle, so
 * the hire can see they get exactly what a trial paid in full comes to.
 */
export function trialSettlementText(
  p: ConfirmedTrialPay,
  o: {
    trialStartsOn?: string | null;
    trialEndsOn?: string | null;
    joiningDate?: string | null;
    offerPay: string;
  },
) {
  const full = formatMoney(p.full, p.currency);
  const paidOn = p.payOn ? ` It will be paid on ${formatDay(p.payOn)}.` : '';
  if (p.extraDays) {
    const trialDates =
      o.trialStartsOn && o.trialEndsOn
        ? ` (${formatDay(o.trialStartsOn)} to ${formatDay(o.trialEndsOn)})`
        : '';
    return `Your trial pay is **${formatMoney(p.amount, p.currency)}**: ${full} for your trial${trialDates}, as set out in the Trial Policy, plus ${formatMoney(p.extraAmount, p.currency)} for the ${dayCount(p.extraDays)} after it (${dayRange(p.extraFrom, p.extraTo)}), at the same daily rate.${paidOn}`;
  }
  if (!p.movedDays)
    return `Your trial payment of **${full}** is settled in full as set out in the Trial Policy.${paidOn}`;
  const amount = formatMoney(p.amount, p.currency);
  const moved = formatMoney(p.movedAmount, p.currency);
  const trial = `${formatDay(o.trialStartsOn)} to ${formatDay(o.trialEndsOn)}`;
  const movedRange =
    p.movedFrom === p.movedTo
      ? formatDay(p.movedFrom)
      : `${formatDay(p.movedFrom)} to ${formatDay(p.movedTo)}`;
  const afterTrial = formatDay(addDays(o.trialEndsOn ?? p.movedTo ?? '', 1));
  const same =
    p.amount > 0 || p.movedAmount === p.full
      ? 'exactly what you would have received'
      : 'no less than you would have received';
  return `## Your trial pay and your pay cycle

So that your pay runs on a clean monthly cycle, your joining date is set to **${formatDay(o.joiningDate)}**, which falls inside your trial (${trial}). Your monthly pay of ${o.offerPay} runs from that date, so it already pays for the last ${dayCount(p.movedDays)} of your trial (${movedRange}).

- **Trial pay in full:** ${full}, as the Trial Policy sets out for a confirmed trial.
- **Already inside your monthly pay:** ${moved}, which is what your monthly pay pays for those ${dayCount(p.movedDays)}.
- **Trial pay paid to you: ${amount}** (${full} less ${moved}).

You do not lose any pay by this. Up to ${formatDay(p.through)}, your trial pay and your monthly pay together come to **${formatMoney(p.totalThrough, p.currency)}**, ${same} had your trial been paid in full and your monthly pay started on ${afterTrial}, the day after your trial.`;
}

/* -------------------------------- next move ------------------------------- */

export interface NextMove {
  /** Who moves next: the hire, the hiring team, or nobody. */
  who: 'them' | 'you' | 'done' | 'ended';
  /** A short label for cards, e.g. "Send agreements". */
  short: string;
  /** One plain sentence. */
  text: string;
}

/** What a hire is waiting on, and who moves next. */
export function hireNext(
  o: {
    step: ONBOARDING_STEP;
    documents: Array<{
      kind: ONBOARDING_DOC_KIND;
      title: string;
      signature?: unknown;
      countersign?: { name?: string; signature?: unknown } | null;
    }>;
    terms?: unknown;
    autoSendAgreements?: boolean | null;
    withoutAgreements?: boolean | null;
    trialStartsOn?: string | null;
    trialEndsOn?: string | null;
  },
  today = todayIst(),
): NextMove {
  const unsigned = (kinds: ONBOARDING_DOC_KIND[]) =>
    o.documents
      .filter((d) => kinds.includes(d.kind) && !d.signature)
      .map((d) => d.title);
  // Signed by the hire, still waiting for the company's signature.
  const toCountersign = (kinds: ONBOARDING_DOC_KIND[]) =>
    o.documents.filter(
      (d) =>
        kinds.includes(d.kind) &&
        d.signature &&
        d.countersign &&
        !d.countersign.signature,
    );
  const countersignMove = (
    kinds: ONBOARDING_DOC_KIND[],
    opens: string,
  ): NextMove | null => {
    const docs = toCountersign(kinds);
    if (!docs.length || unsigned(kinds).length) return null;
    const who = docs[0].countersign?.name;
    return {
      who: 'you',
      short: 'Countersign',
      text: `They signed. ${who ? `${who} countersigns` : 'Countersign'} the ${listTitles(docs.map((d) => d.title))} to ${opens}.`,
    };
  };
  switch (o.step) {
    case ONBOARDING_STEP.DETAILS:
      if (o.withoutAgreements)
        return o.terms
          ? {
              who: 'them',
              short: 'Filling in details',
              text: 'Waiting for their details form. No agreements: their portal access opens by itself after.',
            }
          : {
              who: 'them',
              short: 'Filling in details',
              text: 'Waiting for their details form. No agreements: fill in the terms and their access opens straight after.',
            };
      return o.terms && o.autoSendAgreements
        ? {
            who: 'them',
            short: 'Filling in details',
            text: 'Waiting for their details form. The agreements go out by themselves after.',
          }
        : {
            who: 'them',
            short: 'Filling in details',
            text: 'Waiting for their details form. Fill in the terms now and the agreements go out straight after.',
          };
    case ONBOARDING_STEP.AGREEMENTS: {
      const sent = o.documents.filter((d) => AGREEMENT_ROUND.includes(d.kind));
      if (!sent.length)
        return o.withoutAgreements
          ? {
              who: 'you',
              short: 'Open access',
              text: 'Their details are in. Fill in the terms to open their portal access (no agreements).',
            }
          : {
              who: 'you',
              short: 'Send agreements',
              text: 'Their details are in. Fill in the terms and pick the documents to send, or none to open access straight away.',
            };
      const counter = countersignMove(
        AGREEMENT_ROUND,
        'open their portal access',
      );
      if (counter) return counter;
      const left = unsigned(AGREEMENT_ROUND);
      return {
        who: 'them',
        short: `Signing ${sent.length - left.length} of ${sent.length}`,
        text: `Waiting for them to sign the ${listTitles(left)}.`,
      };
    }
    case ONBOARDING_STEP.TRIAL: {
      const t = trialDay(o.trialStartsOn, o.trialEndsOn, today);
      if (t?.over || (t && t.day >= t.total))
        return {
          who: 'you',
          short: 'Decide the trial',
          text: 'The trial is over. Confirm it to send the offer, or end it.',
        };
      if (t && t.day < 1)
        return {
          who: 'them',
          short: `Starts ${formatDay(o.trialStartsOn)}`,
          text: `Their trial starts on ${formatDay(o.trialStartsOn)}.`,
        };
      return {
        who: 'them',
        short: `Trial day ${t?.day ?? 1} of ${t?.total ?? '?'}`,
        text: `On trial until ${formatDay(o.trialEndsOn)}. You can confirm it early.`,
      };
    }
    case ONBOARDING_STEP.OFFER: {
      const counter = countersignMove(OFFER_DOCS, 'complete the hire');
      if (counter) return counter;
      const left = unsigned(OFFER_DOCS);
      return {
        who: 'them',
        short: 'Signing the offer',
        text: `Waiting for them to sign the ${listTitles(left)}.`,
      };
    }
    case ONBOARDING_STEP.HIRED:
      return {
        who: 'done',
        short: 'Fully hired',
        text: 'Fully hired. Set up their introductory call.',
      };
    case ONBOARDING_STEP.ENDED:
    default:
      return {
        who: 'ended',
        short: 'Ended',
        text: 'Onboarding ended and their access is closed.',
      };
  }
}
