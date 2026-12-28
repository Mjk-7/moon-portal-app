import { db } from '@/lib/mongodb/db-client';
import { ONBOARDING_STEP } from '@/models/onboarding';

import { remindPayDay } from './followUps';
import { addDays, todayIst } from './schedule';
import { syncCompany } from './server';
import { collections } from './store';

/*
 * The daily payments job (vercel.json, 02:45 UTC = 08:15 IST):
 *   - makes pay dates, trial pay and Monday tasks for every company that
 *     uses Payments or has fully hired someone (their pay is set up from
 *     the signed offer), so they are there even if nobody opens the tab;
 *   - reminds owners of a pay date the day before and on the day.
 */
export async function runPaymentsDaily({ dryRun = false } = {}) {
  const { profiles, payments } = await collections();
  const today = todayIst();
  const tomorrow = addDays(today, 1);
  const hired: any[] = await db.onboarding.findMany({
    where: { step: ONBOARDING_STEP.HIRED },
    select: { companyId: true },
  });
  const companyIds = Array.from(
    new Set<string>([
      ...(await profiles.distinct('companyId', { paid: true })),
      ...(await payments.distinct('companyId', { status: 'DUE' })),
      ...hired.map((h) => h.companyId).filter(Boolean),
    ]),
  );
  const result: Array<{
    companyId: string;
    today: number;
    tomorrow: number;
    error?: string;
  }> = [];
  for (const companyId of companyIds) {
    try {
      if (!dryRun) await syncCompany(companyId, { allMondays: true });
      const due = await payments
        .find({ companyId, status: 'DUE', dueOn: { $in: [today, tomorrow] } })
        .toArray();
      const dueToday = due.filter((p) => p.dueOn === today);
      const dueTomorrow = due.filter((p) => p.dueOn === tomorrow);
      if (!dryRun) {
        await remindPayDay(companyId, today, 'today', dueToday);
        await remindPayDay(companyId, tomorrow, 'tomorrow', dueTomorrow);
      }
      result.push({
        companyId,
        today: dueToday.length,
        tomorrow: dueTomorrow.length,
      });
    } catch (e) {
      console.error('[payments] daily', companyId, e);
      result.push({ companyId, today: 0, tomorrow: 0, error: String(e) });
    }
  }
  return { today, companies: result };
}
