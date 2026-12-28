/*
 * Payments: what the company pays its people, kept per company in
 * Admin > Payments. Safe to import in the browser.
 *
 *   PayProfile  one per person per company: Paid or Unpaid, how much, how
 *               often, from when. Someone with no profile is Unpaid.
 *   Payment     one per pay date per person (and one for each trial
 *               payment): what is owed, changes to it, and whether it was
 *               paid. Made a few weeks ahead from the profile.
 */

import { LEGAL } from '@/lib/legal/info';

/**
 * Who every payslip and receipt is from. The Moon Devs pays everyone,
 * whichever company on the portal they work in, so its name is on all of
 * them and never the name of that company.
 */
export const PAYER_NAME = LEGAL.operator;

/** How often someone is paid. Monthly is the default. */
export type PayCycle = 'MONTHLY' | 'BIWEEKLY' | 'WEEKLY';

export const PAY_CYCLES: PayCycle[] = ['MONTHLY', 'BIWEEKLY', 'WEEKLY'];

export const CYCLE_LABEL: Record<PayCycle, string> = {
  MONTHLY: 'Monthly',
  BIWEEKLY: 'Every 2 weeks',
  WEEKLY: 'Weekly',
};

/** "a month", for "₹15,000 a month". */
export const CYCLE_PER: Record<PayCycle, string> = {
  MONTHLY: 'a month',
  BIWEEKLY: 'every 2 weeks',
  WEEKLY: 'a week',
};

export type PayMethod = 'BANK' | 'UPI' | 'CASH';

export const PAY_METHODS: PayMethod[] = ['BANK', 'UPI', 'CASH'];

export const METHOD_LABEL: Record<PayMethod, string> = {
  BANK: 'Bank transfer',
  UPI: 'UPI',
  CASH: 'Cash',
};

/** A pay amount and the day it starts. A raise adds one. */
export interface PayRate {
  amount: number;
  /** YYYY-MM-DD */
  from: string;
}

/** What decides someone's pay dates and amounts. */
export interface PaySetup {
  paid: boolean;
  cycle: PayCycle;
  /** Monthly only: the day of the month (1 to 28). The 1st by default. */
  payDay: number;
  /** Their first paid day (YYYY-MM-DD). */
  startDate: string;
  /** Their last paid day, when they are leaving. */
  endDate?: string | null;
  /** Oldest first. */
  rates: PayRate[];
  currency: string;
}

export interface LogEntry {
  at: string;
  byUserId?: string | null;
  byName?: string | null;
  text: string;
}

/**
 * SALARY comes from a pay set-up; TRIAL from onboarding; CLAIM from an
 * approved claim; ONE_OFF is added by an owner. All but SALARY are only
 * paid on Mondays.
 */
export type PaymentKind = 'SALARY' | 'TRIAL' | 'CLAIM' | 'ONE_OFF';

/** Payments that are only paid on Mondays, with a task for the owner. */
export const MONDAY_KINDS: PaymentKind[] = ['TRIAL', 'CLAIM', 'ONE_OFF'];

export type PaymentStatus = 'DUE' | 'PAID' | 'SKIPPED';

/** A change to one payment, added by an owner. */
export type LineKind = 'BONUS' | 'DEDUCTION' | 'ADVANCE' | 'OFFSET' | 'OTHER';

export const LINE_KINDS: LineKind[] = [
  'BONUS',
  'DEDUCTION',
  'ADVANCE',
  'OFFSET',
  'OTHER',
];

export const LINE_LABEL: Record<LineKind, string> = {
  BONUS: 'Bonus',
  DEDUCTION: 'Deduction',
  ADVANCE: 'Advance taken back',
  OFFSET: 'Offset',
  OTHER: 'Other change',
};

/** Which way each kind moves the total; OFFSET and OTHER can go either way. */
export const LINE_SIGN: Record<LineKind, 1 | -1 | 0> = {
  BONUS: 1,
  DEDUCTION: -1,
  ADVANCE: -1,
  OFFSET: 0,
  OTHER: 0,
};

export interface PaymentLine {
  id: string;
  kind: LineKind;
  /** Signed: a deduction is negative. */
  amount: number;
  reason: string;
  byUserId: string;
  at: string;
}

/* --------------------------------- views ---------------------------------- */

export interface PaySetupView extends PaySetup {
  method: PayMethod | null;
  note: string | null;
  /** Payments are listed from this day (the day pay was first set up). */
  trackFrom: string;
  /** The amount now. */
  amount: number;
  log: LogEntry[];
  updatedAt: string | null;
}

/**
 * How someone's hiring company is known: an owner `picked` it, it is the
 * company of their `onboarding`, or the portal's own company by `default`.
 */
export type HiringSource = 'picked' | 'onboarding' | 'default';

export interface PersonPayView {
  userId: string;
  name: string;
  avatar: string | null;
  title: string | null;
  isOwner: boolean;
  /** False for someone hired through this company who isn't a member of it. */
  member: boolean;
  /** The company they were hired through; their pay is linked to it. */
  hiring: {
    companyId: string;
    companyName: string;
    source: HiringSource;
  } | null;
  setup: PaySetupView | null;
  /** The next pay date and what it pays, when they are paid. */
  next: { dueOn: string; amount: number; currency: string } | null;
  /** Pay found in their onboarding (offer or trial terms), to fill set-up. */
  suggestion: {
    amount: number;
    currency: string;
    startDate: string;
    from: 'offer' | 'terms';
  } | null;
  /** Where to send their money; confidential. */
  bank: BankView | null;
}

export interface PaymentView {
  id: string;
  kind: PaymentKind;
  userId: string | null;
  name: string;
  avatar: string | null;
  /** "December 2026 pay", "Trial pay". */
  label: string;
  periodStart: string | null;
  periodEnd: string | null;
  /** The day it is to be paid (weekends already moved to Monday). */
  dueOn: string;
  currency: string;
  /** The amount before changes. */
  base: number;
  /** How the base was worked out, e.g. "for 12 of 22 working days". */
  baseNote: string | null;
  lines: PaymentLine[];
  total: number;
  status: PaymentStatus;
  paid: {
    on: string;
    method: PayMethod | null;
    reference: string | null;
    byName: string | null;
  } | null;
  skipped: { reason: string; byName: string | null } | null;
  /** Its payslip or receipt, once paid. */
  slip: { number: string; title: SlipTitle } | null;
  log: LogEntry[];
}

/* --------------------------------- claims --------------------------------- */

/** What someone asks to be paid for. */
export type ClaimKind = 'REIMBURSEMENT' | 'OTHER';

export const CLAIM_KIND_LABEL: Record<ClaimKind, string> = {
  REIMBURSEMENT: 'Reimbursement',
  OTHER: 'Other payment',
};

export type ClaimStatus = 'PENDING' | 'APPROVED' | 'DECLINED' | 'WITHDRAWN';

export interface ClaimView {
  id: string;
  companyId: string;
  companyName?: string;
  userId: string;
  name: string;
  avatar: string | null;
  kind: ClaimKind;
  /** What it was for, e.g. "Train to Bengaluru for the shoot". */
  title: string;
  note: string | null;
  amount: number;
  currency: string;
  /** The day the money was spent (YYYY-MM-DD). */
  spentOn: string | null;
  bill: { name: string; type: string } | null;
  status: ClaimStatus;
  /** What was approved, when it differs from what was asked. */
  approvedAmount: number | null;
  /** Why the approved amount differs from what was asked. */
  approveNote: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  declineReason: string | null;
  /** The payment it became, once approved. */
  payment: {
    id: string;
    dueOn: string;
    status: PaymentStatus;
    paidOn: string | null;
  } | null;
  createdAt: string;
}

/**
 * Someone's money in three numbers, for the payments box on Home: every
 * rupee is in one of them. Amounts in another currency are left out.
 */
export interface PaySummary {
  currency: string;
  /** Pay and approved claims with a pay date, not paid yet. */
  incoming: { amount: number; count: number; nextOn: string | null };
  /** Claims an owner has not answered yet. */
  pending: { amount: number; count: number };
  /** Paid to them since the financial year began (1 April). */
  received: { amount: number; count: number; since: string };
}

/** Someone's own pay, on their page (/user?tab=pay). */
export interface MyPayView {
  today: string;
  summary: PaySummary;
  /** The companies they work in, and the one they were hired through. */
  companies: Array<{
    companyId: string;
    companyName: string;
    /** False for their hiring company when they aren't a member of it. */
    member: boolean;
    /** True for the company they were hired through. */
    hiring: boolean;
    /** Set when they are Paid in this company. */
    pay: {
      amount: number;
      currency: string;
      cycle: PayCycle;
      payDay: number;
      next: { dueOn: string; amount: number } | null;
    } | null;
  }>;
  claims: ClaimView[];
  /** Their own bank details, to change them. */
  bank: BankView | null;
  /** Payments to them, due and recent. */
  payments: Array<PaymentView & { companyName: string }>;
}

/**
 * What someone who handles pay has to pay or decide, across the companies
 * they handle it in (Home).
 */
export interface PayTodoView {
  today: string;
  /** Due payments: late ones, today's, and those of the days ahead. */
  payments: Array<
    PaymentView & {
      companyId: string;
      companyName: string;
      /** How the person is usually paid, and where. */
      method: PayMethod | null;
      bank: BankView | null;
    }
  >;
  /** Claims waiting for a decision, by company. */
  claims: Array<{
    companyId: string;
    companyName: string;
    count: number;
    amount: number;
  }>;
}

/** Every payment to someone, for their payment history (/payments/history). */
export interface MyPayHistoryView {
  today: string;
  summary: PaySummary;
  /** Where they can claim from: as in My pay. */
  companies: Array<{ companyId: string; companyName: string; hiring: boolean }>;
  /** Paid ones newest first, after those still to be paid. */
  payments: Array<PaymentView & { companyName: string }>;
  claims: ClaimView[];
  bank: BankView | null;
}

export interface PaymentsView {
  today: string;
  companyId: string;
  canEdit: boolean;
  people: PersonPayView[];
  /** Waiting claims, then those decided in the last months. */
  claims: ClaimView[];
  /** Company owners, one of whom gets the Monday payments task. */
  owners: Array<{ userId: string; name: string }>;
  /** Who gets the Monday payments task now. */
  mondayTaskUserId: string | null;
  /** False while it simply goes to the first owner. */
  mondayTaskPicked: boolean;
  /** Due payments up to a few weeks ahead, soonest first. */
  upcoming: PaymentView[];
  /** Paid and skipped payments of the last months, newest first. */
  history: PaymentView[];
}

/* -------------------------------- helpers --------------------------------- */

export function formatAmount(amount: number, currency = 'INR') {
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

/** "+₹2,000" or "−₹500". */
export const signedAmount = (amount: number, currency = 'INR') =>
  `${amount < 0 ? '−' : '+'}${formatAmount(Math.abs(amount), currency)}`;

/* ------------------------------ bank details ------------------------------ */

/** Where someone is paid. Asked on the onboarding details form; confidential. */
export interface BankDetails {
  /** India's Permanent Account Number, e.g. ABCDE1234F. */
  pan: string | null;
  accountName: string | null;
  accountNumber: string | null;
  ifsc: string | null;
  bankName: string | null;
  upi: string | null;
}

export interface BankView extends BankDetails {
  updatedAt: string;
  updatedByName: string | null;
}

export const BANK_FIELDS: Array<keyof BankDetails> = [
  'pan',
  'accountName',
  'accountNumber',
  'ifsc',
  'bankName',
  'upi',
];

/**
 * A UPI payment link, in the format every UPI app reads (NPCI's linking
 * spec): shown as a QR code or opened on a phone, it fills in who to pay,
 * how much and what for. Null without a UPI ID or an amount, and for pay
 * that isn't in rupees.
 */
export function upiPayUrl(o: {
  upi: string | null | undefined;
  /** The payee's name as the app shows it before paying. */
  name: string;
  amount: number;
  currency?: string;
  note?: string | null;
}) {
  const upi = (o.upi ?? '').trim();
  if (!upi || !(o.amount > 0) || (o.currency ?? 'INR') !== 'INR') return null;
  const parts = [
    // UPI apps expect the @ of the address as it is.
    `pa=${encodeURIComponent(upi).replace(/%40/g, '@')}`,
    `pn=${encodeURIComponent(o.name.trim().slice(0, 50))}`,
    `am=${o.amount.toFixed(2)}`,
    'cu=INR',
  ];
  const note = (o.note ?? '').trim().slice(0, 50);
  if (note) parts.push(`tn=${encodeURIComponent(note)}`);
  return `upi://pay?${parts.join('&')}`;
}

/** "•••• 4821" */
export const maskAccount = (n: string | null | undefined) =>
  n ? `•••• ${n.slice(-4)}` : '';

/** "HDFC Bank •••• 4821" or "UPI name@okhdfc", the way the person is paid. */
export function payToText(b: BankDetails | null | undefined) {
  if (!b) return null;
  const parts: string[] = [];
  if (b.accountNumber)
    parts.push(
      `${b.bankName || b.ifsc?.slice(0, 4) || 'Bank'} ${maskAccount(b.accountNumber)}`,
    );
  if (b.upi) parts.push(`UPI ${b.upi}`);
  return parts.length ? parts.join(' · ') : null;
}

/* ------------------------------ payslips ---------------------------------- */

export type SlipTitle = 'Payslip' | 'Payment receipt';

/** Pay gets a payslip; claims and one-off payments a receipt. */
export const slipTitle = (kind: PaymentKind): SlipTitle =>
  kind === 'SALARY' || kind === 'TRIAL' ? 'Payslip' : 'Payment receipt';

export const slipUrl = (paymentId: string) => `/api/payments/${paymentId}/slip`;

/** The same PDF, saved to the device instead of opened. */
export const slipDownloadUrl = (paymentId: string) =>
  `${slipUrl(paymentId)}?download=1`;
