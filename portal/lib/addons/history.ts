import type { AddonChange } from './types';

/*
 * Services tell us a total ("12,300 subscribers"), not how much it grew. So
 * each time a box is read its totals are kept, and growth is the difference
 * between two of them that far apart. Nothing is guessed: with no reading
 * from back then, there is no number yet.
 */

/** A box's totals at one moment. */
export type Reading = { at: string; values: Record<string, number> };

const HOUR = 3_600_000;

/** The daily job may run up to an hour late, so days are never exact. */
const NEWEST_WITHIN = 26 * HOUR;

/**
 * How long readings are kept. YouTube's rules allow public numbers to be
 * stored for 30 days at most, which also covers the 28 days shown.
 */
export const KEEP_DAYS = 30;

/** The oldest time a reading may have, as stored. */
export const keepFrom = (now = Date.now()) =>
  new Date(now - KEEP_DAYS * 24 * HOUR).toISOString();

/**
 * How much `key` grew over `hours`, ending at the newest reading that has
 * another one that long before it (give or take `slack` hours). Null when no
 * two readings of the last day are that far apart.
 */
function growth(
  readings: Reading[],
  key: string,
  hours: number,
  slack: number,
): AddonChange | null {
  const rows = readings
    .filter((r) => typeof r.values?.[key] === 'number')
    .map((r) => ({ at: Date.parse(r.at), value: r.values[key] }))
    .sort((a, b) => b.at - a.at);
  for (const end of rows) {
    if (rows[0].at - end.at > NEWEST_WITHIN) break;
    const target = end.at - hours * HOUR;
    const start = rows
      .filter((r) => Math.abs(r.at - target) <= slack * HOUR)
      .sort((a, b) => Math.abs(a.at - target) - Math.abs(b.at - target))[0];
    if (start)
      return {
        value: end.value - start.value,
        from: new Date(start.at).toISOString(),
        to: new Date(end.at).toISOString(),
      };
  }
  return null;
}

/** Growth over the last 48 hours and 28 days. */
export const growthOf = (readings: Reading[], key: string) => ({
  last48h: growth(readings, key, 48, 3),
  last28d: growth(readings, key, 28 * 24, 24),
});
