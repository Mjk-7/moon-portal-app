import { randomUUID } from 'crypto';
import { ObjectId } from 'mongodb';

import { guardOverPlan } from '@/lib/budget/checks';
import { db } from '@/lib/mongodb/db-client';
import type { SessionUser } from '@/lib/permissions/server';
import { getMembership } from '@/lib/workspace/server';

import {
  notifyClaimDecision,
  notifyNewClaim,
  syncMondayTask,
} from './followUps';
import { hiringCompanyOf } from './hiring';
import { isDay, longDay, mondayOnOrAfter, todayIst } from './schedule';
import { billPrefix, checkBill, presignBillUpload } from './storage';
import {
  asAmount,
  asText,
  type ClaimDoc,
  collections,
  companyPeople,
  logEntry,
  nowIso,
  type PaymentDoc,
  PaymentError,
  toObjectId,
} from './store';
import {
  CLAIM_KIND_LABEL,
  type ClaimKind,
  type ClaimView,
  formatAmount,
  type PaymentStatus,
} from './types';

/*
 * Claims: anyone in a company asks to be paid back (a reimbursement) or
 * paid for something else, with the bill. An owner approves (the amount can
 * change), or declines with a reason. An approved claim becomes a payment
 * on the very next Monday (the same day when approved on a Monday), and
 * that Monday's task for the owner lists it.
 *
 * Owners can also add a one-off payment for anyone; it goes on a Monday too.
 */

const CLAIM_KINDS: ClaimKind[] = ['REIMBURSEMENT', 'OTHER'];

/** Decided claims shown in Admin > Payments for this long. */
const DECIDED_DAYS = 120;

/**
 * A claim goes to a company the person works in, or to the one they were
 * hired through, of which they need not be a member (./hiring).
 */
async function requireMember(actor: SessionUser, companyId: string) {
  const [member, company] = await Promise.all([
    getMembership(actor.id, companyId),
    db.company.findUnique({ where: { id: companyId } }),
  ]);
  if (!company) throw new PaymentError(404, 'Company not found.');
  if (company.isPersonal)
    throw new PaymentError(
      400,
      'Claims are for a company, not your own space.',
    );
  if (!member && (await hiringCompanyOf(actor.id))?.companyId !== companyId)
    throw new PaymentError(404, 'Company not found.');
  return member;
}

/* --------------------------------- views ---------------------------------- */

export function claimView(
  c: ClaimDoc,
  payments: Map<string, PaymentDoc>,
  avatars?: Map<string, string | null>,
): ClaimView {
  const p = c.paymentId ? payments.get(c.paymentId) : undefined;
  return {
    id: c._id.toString(),
    companyId: c.companyId,
    userId: c.userId,
    name: c.name,
    avatar: avatars?.get(c.userId) ?? null,
    kind: c.kind,
    title: c.title,
    note: c.note,
    amount: c.amount,
    currency: c.currency,
    spentOn: c.spentOn,
    bill: c.bill ? { name: c.bill.name, type: c.bill.type } : null,
    status: c.status,
    approvedAmount: c.approvedAmount,
    approveNote: c.approveNote ?? null,
    decidedByName: c.decided?.name ?? null,
    decidedAt: c.decided?.at ?? null,
    declineReason: c.declineReason,
    payment: p
      ? {
          id: p._id.toString(),
          dueOn: p.dueOn,
          status: p.status as PaymentStatus,
          paidOn: p.paid?.on ?? null,
        }
      : null,
    createdAt: c.createdAt,
  };
}

/** The payments some claims became, by id. */
export async function paymentsOf(list: ClaimDoc[]) {
  const ids = list
    .map((c) => toObjectId(c.paymentId))
    .filter(Boolean) as ObjectId[];
  if (!ids.length) return new Map<string, PaymentDoc>();
  const { payments } = await collections();
  const docs = await payments.find({ _id: { $in: ids } }).toArray();
  return new Map(docs.map((d) => [d._id.toString(), d]));
}

/** Waiting claims, then those decided lately, for Admin > Payments. */
export async function companyClaims(
  companyId: string,
  avatars: Map<string, string | null>,
) {
  const { claims } = await collections();
  const since = new Date(Date.now() - DECIDED_DAYS * 86400000).toISOString();
  const list = await claims
    .find({
      companyId,
      $or: [{ status: 'PENDING' }, { updatedAt: { $gte: since } }],
    })
    .sort({ createdAt: -1 })
    .limit(300)
    .toArray();
  const payments = await paymentsOf(list);
  const views = list.map((c) => claimView(c, payments, avatars));
  // Waiting ones first, oldest first; then the rest, newest first.
  const pending = views
    .filter((c) => c.status === 'PENDING')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return [...pending, ...views.filter((c) => c.status !== 'PENDING')];
}

/* --------------------------------- asking --------------------------------- */

/** A signed link to upload a bill before the claim is sent. */
export async function billUpload(
  actor: SessionUser,
  body: Record<string, unknown>,
) {
  const companyId = asText(body.companyId, 64);
  if (!companyId) throw new PaymentError(400, 'Pick a company.');
  await requireMember(actor, companyId);
  const type = asText(body.fileType, 100) ?? '';
  const size = Number(body.size) || 0;
  const problem = checkBill(type, size);
  if (problem) throw new PaymentError(400, problem);
  const name = asText(body.fileName, 120) ?? 'bill';
  const ext = name.includes('.')
    ? name
        .split('.')
        .pop()!
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')
        .slice(0, 5)
    : '';
  const key = `${billPrefix(companyId, actor.id)}${Date.now()}-${randomUUID().slice(0, 8)}${ext ? `.${ext}` : ''}`;
  const upload = await presignBillUpload(key, type, size);
  return { key, ...upload };
}

/**
 * Sends a claim: `{ companyId, kind, title, amount, spentOn?, note?,
 * bill?: { key, name, type, size } }`.
 */
export async function createClaim(
  actor: SessionUser,
  body: Record<string, unknown>,
) {
  const companyId = asText(body.companyId, 64);
  if (!companyId) throw new PaymentError(400, 'Pick a company.');
  await requireMember(actor, companyId);
  const kind = CLAIM_KINDS.includes(body.kind as ClaimKind)
    ? (body.kind as ClaimKind)
    : 'REIMBURSEMENT';
  const title = asText(body.title, 160);
  if (!title) throw new PaymentError(400, 'Say what it was for.');
  const amount = asAmount(body.amount);
  if (!amount) throw new PaymentError(400, 'Enter the amount.');
  const spentOn = isDay(body.spentOn) ? body.spentOn : null;
  if (spentOn && spentOn > todayIst())
    throw new PaymentError(400, 'The day it was spent can’t be ahead.');

  let bill: ClaimDoc['bill'] = null;
  const raw = body.bill as Record<string, unknown> | null | undefined;
  if (raw && typeof raw === 'object') {
    const key = asText(raw.key, 300);
    if (!key || !key.startsWith(billPrefix(companyId, actor.id)))
      throw new PaymentError(400, 'That bill was not uploaded here.');
    const type = asText(raw.type, 100) ?? '';
    const size = Number(raw.size) || 0;
    const problem = checkBill(type, size);
    if (problem) throw new PaymentError(400, problem);
    bill = { key, name: asText(raw.name, 120) ?? 'bill', type, size };
  }
  if (kind === 'REIMBURSEMENT' && !bill)
    throw new PaymentError(400, 'Attach a photo or PDF of the bill.');

  const people = await companyPeople(companyId);
  const name =
    people.find((p) => p.userId === actor.id)?.name || actor.name || 'Someone';
  const at = nowIso();
  const doc: ClaimDoc = {
    _id: new ObjectId(),
    companyId,
    userId: actor.id,
    name,
    kind,
    title,
    note: asText(body.note, 1000),
    amount,
    currency: 'INR',
    spentOn,
    bill,
    status: 'PENDING',
    approvedAmount: null,
    decided: null,
    declineReason: null,
    paymentId: null,
    log: [
      logEntry(
        actor,
        `Asked for ${formatAmount(amount)}: ${CLAIM_KIND_LABEL[kind]}`,
      ),
    ],
    createdAt: at,
    updatedAt: at,
  };
  const { claims } = await collections();
  await claims.insertOne(doc);
  await notifyNewClaim(doc);
  return doc;
}

export async function loadClaim(claimId: string) {
  const id = toObjectId(claimId);
  if (!id) throw new PaymentError(404, 'Claim not found.');
  const { claims } = await collections();
  const doc = await claims.findOne({ _id: id });
  if (!doc) throw new PaymentError(404, 'Claim not found.');
  return doc;
}

/** The person takes back a claim nobody has decided yet. */
export async function withdrawClaim(actor: SessionUser, claim: ClaimDoc) {
  if (claim.userId !== actor.id)
    throw new PaymentError(403, 'Only the person who asked can take it back.');
  if (claim.status !== 'PENDING')
    throw new PaymentError(409, 'It has already been decided.');
  const { claims } = await collections();
  await claims.updateOne(
    { _id: claim._id, status: 'PENDING' },
    {
      $set: { status: 'WITHDRAWN', updatedAt: nowIso() },
      $push: { log: logEntry(actor, 'Taken back') },
    },
  );
}

/* -------------------------------- deciding -------------------------------- */

/**
 * Approves a claim (`amount` can be lowered or raised) and puts it on the
 * next Monday as a payment.
 */
export async function approveClaim(
  actor: SessionUser,
  claim: ClaimDoc,
  body: Record<string, unknown>,
) {
  if (claim.status !== 'PENDING')
    throw new PaymentError(409, 'It has already been decided.');
  const amount =
    body.amount === undefined || body.amount === null || body.amount === ''
      ? claim.amount
      : asAmount(body.amount);
  if (!amount) throw new PaymentError(400, 'Enter the amount to pay.');
  const { claims, payments } = await collections();
  const at = nowIso();
  const today = todayIst();
  const dueOn = mondayOnOrAfter(today);
  if (claim.currency === 'INR')
    await guardOverPlan(
      actor,
      claim.companyId,
      { system: 'claims' },
      amount,
      dueOn,
      `${claim.name}’s claim for ${formatAmount(amount)}`,
    );
  const paymentId = new ObjectId();
  const note = asText(body.note, 300);

  const res = await claims.updateOne(
    { _id: claim._id, status: 'PENDING' },
    {
      $set: {
        status: 'APPROVED',
        approvedAmount: amount,
        approveNote: note,
        decided: { userId: actor.id, name: actor.name ?? null, at },
        paymentId: paymentId.toString(),
        updatedAt: at,
      },
      $push: {
        log: logEntry(
          actor,
          `Approved ${formatAmount(amount)}${amount !== claim.amount ? ` (asked ${formatAmount(claim.amount)})` : ''}${note ? `: ${note}` : ''}, paid ${longDay(dueOn)}`,
        ),
      },
    },
  );
  if (!res.modifiedCount)
    throw new PaymentError(409, 'It has already been decided.');

  const payment: PaymentDoc = {
    _id: paymentId,
    companyId: claim.companyId,
    key: `claim:${claim._id.toString()}`,
    kind: 'CLAIM',
    userId: claim.userId,
    name: claim.name,
    label: `${CLAIM_KIND_LABEL[claim.kind]}: ${claim.title}`,
    periodStart: claim.spentOn,
    periodEnd: claim.spentOn,
    dueOn,
    currency: claim.currency,
    base: amount,
    baseNote:
      amount !== claim.amount
        ? `asked ${formatAmount(claim.amount)}${note ? `; ${note}` : ''}`
        : null,
    lines: [],
    total: amount,
    status: 'DUE',
    paid: null,
    skipped: null,
    claimId: claim._id.toString(),
    log: [logEntry(actor, 'Made from an approved claim')],
    createdAt: at,
    updatedAt: at,
  };
  await payments.updateOne(
    { companyId: claim.companyId, key: payment.key },
    { $setOnInsert: payment },
    { upsert: true },
  );
  const decided = {
    ...claim,
    status: 'APPROVED' as const,
    approvedAmount: amount,
    approveNote: note,
  };
  await syncMondayTask(claim.companyId, dueOn);
  await notifyClaimDecision(decided, dueOn);
}

export async function declineClaim(
  actor: SessionUser,
  claim: ClaimDoc,
  body: Record<string, unknown>,
) {
  if (claim.status !== 'PENDING')
    throw new PaymentError(409, 'It has already been decided.');
  const reason = asText(body.reason, 300);
  if (!reason) throw new PaymentError(400, 'Say why, so they know.');
  const { claims } = await collections();
  const at = nowIso();
  await claims.updateOne(
    { _id: claim._id, status: 'PENDING' },
    {
      $set: {
        status: 'DECLINED',
        declineReason: reason,
        decided: { userId: actor.id, name: actor.name ?? null, at },
        updatedAt: at,
      },
      $push: { log: logEntry(actor, `Declined: ${reason}`) },
    },
  );
  await notifyClaimDecision({
    ...claim,
    status: 'DECLINED',
    declineReason: reason,
  });
}

/* --------------------------------- one-off -------------------------------- */

/**
 * An owner adds a payment for anyone in the company: `{ companyId, userId,
 * amount, title }`. It goes on the next Monday.
 */
export async function addOneOff(
  actor: SessionUser,
  companyId: string,
  body: Record<string, unknown>,
) {
  const userId = asText(body.userId, 64);
  const people = await companyPeople(companyId);
  const person = people.find((p) => p.userId === userId);
  if (!person) throw new PaymentError(400, 'Pick someone in the company.');
  const amount = asAmount(body.amount);
  if (!amount) throw new PaymentError(400, 'Enter the amount.');
  const title = asText(body.title, 160);
  if (!title) throw new PaymentError(400, 'Say what it is for.');
  const dueOn = mondayOnOrAfter(
    isDay(body.after) && body.after > todayIst() ? body.after : todayIst(),
  );
  await guardOverPlan(
    actor,
    companyId,
    { system: 'people' },
    amount,
    dueOn,
    `A one-off payment of ${formatAmount(amount)} to ${person.name}`,
  );
  const at = nowIso();
  const { payments } = await collections();
  await payments.insertOne({
    _id: new ObjectId(),
    companyId,
    key: `once:${randomUUID()}`,
    kind: 'ONE_OFF',
    userId: person.userId,
    name: person.name,
    label: title,
    periodStart: null,
    periodEnd: null,
    dueOn,
    currency: 'INR',
    base: amount,
    baseNote: null,
    lines: [],
    total: amount,
    status: 'DUE',
    paid: null,
    skipped: null,
    log: [logEntry(actor, `Added: ${formatAmount(amount)} for ${title}`)],
    createdAt: at,
    updatedAt: at,
  });
  await syncMondayTask(companyId, dueOn, people);
  return dueOn;
}
