import type { SessionUser } from '@/lib/permissions/server';

import { asText, type BankDoc, collections, logEntry, nowIso } from './store';
import { BANK_FIELDS, type BankDetails, type BankView } from './types';

/*
 * Bank details: PAN, bank account and UPI, kept once per person (PayBank,
 * by user id) and used by every company that pays them. Asked on the
 * onboarding details form, changed by the person in My pay, and seen only
 * by them and those with payments:read in a company they belong to or were
 * hired through (./hiring). The log says when they changed, never the old
 * numbers.
 */

const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const ACCOUNT = /^[0-9]{6,20}$/;
const UPI = /^[a-zA-Z0-9._-]{2,}@[a-zA-Z][a-zA-Z0-9.-]{1,}$/;

/**
 * Reads bank details from a form. Every field is optional, but an account
 * number needs the holder's name and IFSC with it. Errors come back by field.
 */
export function parseBank(raw: unknown): {
  bank: BankDetails;
  errors: Partial<Record<keyof BankDetails, string>>;
} {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const errors: Partial<Record<keyof BankDetails, string>> = {};
  const pan = asText(r.pan, 20)?.toUpperCase().replace(/\s+/g, '') ?? null;
  if (pan && !PAN.test(pan)) errors.pan = 'A PAN looks like ABCDE1234F.';
  const accountNumber =
    asText(r.accountNumber, 30)?.replace(/[\s-]+/g, '') ?? null;
  if (accountNumber && !ACCOUNT.test(accountNumber))
    errors.accountNumber = 'Only the digits of the account number.';
  const ifsc = asText(r.ifsc, 20)?.toUpperCase().replace(/\s+/g, '') ?? null;
  if (ifsc && !IFSC.test(ifsc)) errors.ifsc = 'An IFSC looks like HDFC0001234.';
  const accountName = asText(r.accountName, 120);
  if (accountNumber && !ifsc) errors.ifsc = 'Add the IFSC of the branch.';
  if (accountNumber && !accountName)
    errors.accountName = 'The name on the account.';
  const upi = asText(r.upi, 80)?.replace(/\s+/g, '') ?? null;
  if (upi && !UPI.test(upi)) errors.upi = 'A UPI ID looks like name@okhdfc.';
  return {
    bank: {
      pan,
      accountName,
      accountNumber,
      ifsc,
      bankName: asText(r.bankName, 80),
      upi,
    },
    errors,
  };
}

export const hasBank = (b: BankDetails) => BANK_FIELDS.some((k) => !!b[k]);

/**
 * Reads only a UPI ID (the payments box on Home and the phone ask for
 * nothing else) and answers the person's details with it set; the rest
 * stays as it was. Blank takes the UPI ID away.
 */
export async function parseUpi(
  userId: string,
  raw: unknown,
): Promise<{ bank: BankDetails; error: string | null }> {
  const upi = asText(raw, 80)?.replace(/\s+/g, '') ?? null;
  const { banks } = await collections();
  const before = bankView(await banks.findOne({ _id: userId }));
  const bank: BankDetails = {
    pan: before?.pan ?? null,
    accountName: before?.accountName ?? null,
    accountNumber: before?.accountNumber ?? null,
    ifsc: before?.ifsc ?? null,
    bankName: before?.bankName ?? null,
    upi,
  };
  return {
    bank,
    error: upi && !UPI.test(upi) ? 'A UPI ID looks like name@okhdfc.' : null,
  };
}

/** Saves someone's details; `actor` is null for the onboarding form. */
export async function saveBank(
  userId: string,
  bank: BankDetails,
  actor: Pick<SessionUser, 'id' | 'name'> | null,
  where: string,
) {
  const { banks } = await collections();
  const before = await banks.findOne({ _id: userId });
  const changed = BANK_FIELDS.filter(
    (k) => (before?.[k] ?? null) !== (bank[k] ?? null),
  );
  if (before && !changed.length) return;
  const at = nowIso();
  const label: Record<keyof BankDetails, string> = {
    pan: 'PAN',
    accountName: 'account name',
    accountNumber: 'account number',
    ifsc: 'IFSC',
    bankName: 'bank',
    upi: 'UPI ID',
  };
  await banks.updateOne(
    { _id: userId },
    {
      $set: { ...bank, updatedAt: at, updatedByName: actor?.name ?? null },
      $push: {
        log: logEntry(
          actor,
          before
            ? `Changed ${changed.map((k) => label[k]).join(', ')} (${where})`
            : `Added (${where})`,
        ),
      },
    },
    { upsert: true },
  );
}

export function bankView(d: BankDoc | null | undefined): BankView | null {
  if (!d) return null;
  return {
    pan: d.pan ?? null,
    accountName: d.accountName ?? null,
    accountNumber: d.accountNumber ?? null,
    ifsc: d.ifsc ?? null,
    bankName: d.bankName ?? null,
    upi: d.upi ?? null,
    updatedAt: d.updatedAt,
    updatedByName: d.updatedByName ?? null,
  };
}

/** Bank details of several people, by user id. */
export async function banksFor(userIds: string[]) {
  const ids = Array.from(new Set(userIds.filter(Boolean)));
  if (!ids.length) return new Map<string, BankView>();
  const { banks } = await collections();
  const docs = await banks.find({ _id: { $in: ids } }).toArray();
  return new Map(docs.map((d) => [d._id, bankView(d)!]));
}
