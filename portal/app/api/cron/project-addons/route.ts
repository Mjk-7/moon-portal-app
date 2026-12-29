import { NextResponse } from 'next/server';

import { refreshAllAddons } from '@/lib/addons/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Reads the numbers of every addon once a day (see vercel.json), so each has
 * a reading from two days and four weeks ago to compare with, renews
 * Instagram sign-ins and clears readings over 30 days old. With CRON_SECRET
 * set, only Vercel may call it.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const data = await refreshAllAddons();
  return NextResponse.json({ status: 'success', data });
}
