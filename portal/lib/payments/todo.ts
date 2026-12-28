import { hasPermission } from '@/lib/permissions/matching';
import type { SessionUser } from '@/lib/permissions/server';
import { getWorkspaceForUser } from '@/lib/workspace/server';

import { banksFor } from './bank';
import { addDays, todayIst } from './schedule';
import { avatarsFor, collections, paymentView } from './store';
import type { PayTodoView } from './types';

/*
 * Home, for someone who handles pay: the payments that are due and the
 * claims waiting for a decision, across every company they handle pay in.
 * It reads what Payments already made (the tab and the daily job make the
 * pay dates); nothing is made here, so Home stays quick.
 */

/** A pay date shows on Home this many days before it is due. */
export const TODO_AHEAD_DAYS = 7;

export async function payTodoView(actor: SessionUser): Promise<PayTodoView> {
  const today = todayIst();
  const workspace = await getWorkspaceForUser(actor, { orderByPoints: false });
  const mine = workspace.filter(
    (w) =>
      !w.company.isPersonal && hasPermission(w.permissions, 'payments:edit'),
  );
  if (!mine.length) return { today, payments: [], claims: [] };
  const companyIds = mine.map((w) => w.company.id);
  const nameOf = new Map(mine.map((w) => [w.company.id, w.company.name]));

  const { payments, claims, profiles } = await collections();
  const [due, waiting] = await Promise.all([
    payments
      .find({
        companyId: { $in: companyIds },
        status: 'DUE',
        dueOn: { $lte: addDays(today, TODO_AHEAD_DAYS) },
      })
      .sort({ dueOn: 1, name: 1 })
      .limit(100)
      .toArray(),
    claims
      .find({ companyId: { $in: companyIds }, status: 'PENDING' })
      .toArray(),
  ]);
  const userIds = Array.from(
    new Set(due.map((d) => d.userId).filter(Boolean)),
  ) as string[];
  const [avatars, banks, setups] = await Promise.all([
    avatarsFor(userIds),
    banksFor(userIds),
    userIds.length
      ? profiles
          .find({ companyId: { $in: companyIds }, userId: { $in: userIds } })
          .toArray()
      : [],
  ]);
  const methodOf = new Map(
    setups.map((s) => [`${s.companyId}:${s.userId}`, s.method ?? null]),
  );

  const byCompany = new Map<string, { count: number; amount: number }>();
  for (const c of waiting) {
    const sum = byCompany.get(c.companyId) ?? { count: 0, amount: 0 };
    sum.count += 1;
    if (c.currency === 'INR') sum.amount += c.amount;
    byCompany.set(c.companyId, sum);
  }

  return {
    today,
    payments: due.map((d) => ({
      ...paymentView(d, avatars),
      log: [],
      companyId: d.companyId,
      companyName: nameOf.get(d.companyId) ?? '',
      method: d.userId
        ? (methodOf.get(`${d.companyId}:${d.userId}`) ?? null)
        : null,
      bank: d.userId ? (banks.get(d.userId) ?? null) : null,
    })),
    claims: companyIds
      .filter((id) => byCompany.has(id))
      .map((id) => ({
        companyId: id,
        companyName: nameOf.get(id) ?? '',
        ...byCompany.get(id)!,
      })),
  };
}
