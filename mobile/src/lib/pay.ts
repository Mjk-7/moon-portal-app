import { useQuery } from '@tanstack/react-query';
import { File } from 'expo-file-system';
import { FileSystemUploadType, uploadAsync } from 'expo-file-system/legacy';

import { api } from './api';
import { queryClient } from './query';

/*
 * Claiming a reimbursement, as the Payments box on the website's Home does
 * (portal/lib/payments): the photo of the bill goes straight to storage
 * through a signed link, then the claim is sent with it. The company's owners
 * see it under Admin > Payments and it is paid on a Monday once approved.
 */

export type ClaimStatus = 'PENDING' | 'APPROVED' | 'DECLINED' | 'WITHDRAWN';

export type MyClaim = {
  id: string;
  companyId: string;
  companyName?: string;
  kind: 'REIMBURSEMENT' | 'OTHER';
  title: string;
  amount: number;
  currency: string;
  spentOn: string | null;
  status: ClaimStatus;
  approvedAmount: number | null;
  declineReason: string | null;
  /** The payment it became, once approved. */
  payment: {
    id: string;
    dueOn: string;
    status: 'DUE' | 'PAID' | 'SKIPPED';
    paidOn: string | null;
  } | null;
};

/** The person's own pay (GET /api/me/pay), as far as the app shows it. */
export type MyPay = {
  today: string;
  /**
   * The companies to claim from: where they work, and the one they were
   * hired through (`hiring`), of which they need not be a member.
   */
  companies: { companyId: string; companyName: string; hiring?: boolean }[];
  claims: MyClaim[];
  /** Their saved bank details; a claim is paid to the UPI ID. */
  bank: { upi: string | null } | null;
};

export type ClaimBill = { key: string; name: string; type: string; size: number };

const key = ['my-pay'];

export function useMyPay() {
  return useQuery({ queryKey: key, queryFn: () => api<MyPay>('/api/me/pay') });
}

const keep = (view: MyPay) => {
  queryClient.setQueryData(key, view);
  return view;
};

/** Sends the photo of the bill to storage and answers what to send with the claim. */
export async function uploadClaimBill(
  companyId: string,
  file: { uri: string; name: string; type: string },
): Promise<ClaimBill> {
  const size = new File(file.uri).size;
  if (!size) throw new Error('The photo is empty.');
  const upload = await api<{ key: string; url: string; headers: Record<string, string> }>(
    '/api/me/pay/upload',
    { method: 'POST', body: { companyId, fileName: file.name, fileType: file.type, size } },
  );
  const put = await uploadAsync(upload.url, file.uri, {
    httpMethod: 'PUT',
    headers: upload.headers,
    uploadType: FileSystemUploadType.BINARY_CONTENT,
  });
  if (put.status < 200 || put.status >= 300)
    throw new Error(`The upload didn’t go through (${put.status}).`);
  return { key: upload.key, name: file.name, type: file.type, size };
}

/** Sends a reimbursement claim with its bill. */
export const sendClaim = (claim: {
  companyId: string;
  title: string;
  amount: number;
  spentOn: string;
  note: string;
  bill: ClaimBill;
}) =>
  api<MyPay>('/api/me/pay', { method: 'POST', body: { ...claim, kind: 'REIMBURSEMENT' } }).then(keep);

/** Takes back a claim nobody has decided yet. */
export const takeBackClaim = (claimId: string) =>
  api<MyPay>(`/api/me/pay/claims/${claimId}`, { method: 'DELETE' }).then(keep);

/** Saves the UPI ID they are paid to, leaving their other bank details as they are. */
export const saveUpi = (upi: string) =>
  api<MyPay>('/api/me/pay/bank', { method: 'PATCH', body: { upi, from: 'app' } }).then(keep);
