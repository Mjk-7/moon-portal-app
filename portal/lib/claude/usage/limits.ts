import type { LimitReading, WeekBar } from './types';

/*
 * Turning limit readings into what a page shows. A reading says "the week
 * is at 41%, it resets on Thursday": what one day added is the difference
 * between that day's readings, and a new reset time means the week started
 * again from zero.
 */

/** A reading with the day (in the person's timezone) it was taken on. */
export interface DatedReading {
  day: string;
  reading: LimitReading;
}

export interface DayLimits {
  /** Percent of the weekly limit added that day. */
  weekAdded: number;
  weekEnd: number | null;
  sessionPeak: number | null;
  sessionHits: number;
}

/** The same reset time can come a few seconds apart between readings. */
const SAME_RESET_SECONDS = 300;
/** A session or week counts as "hit" from here: readings come rounded. */
export const AT_LIMIT = 99.5;

interface Window extends WeekBar {
  byDay: Map<string, number>;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Readings in time order, as per-day numbers and the weeks of the limit
 * they fall in (oldest first).
 */
export function readLimits(readings: DatedReading[]): {
  days: Map<string, DayLimits>;
  weeks: WeekBar[];
} {
  const sorted = [...readings].sort((a, b) => a.reading[0] - b.reading[0]);
  const days = new Map<string, DayLimits>();
  const dayOf = (day: string) => {
    let d = days.get(day);
    if (!d) {
      d = { weekAdded: 0, weekEnd: null, sessionPeak: null, sessionHits: 0 };
      days.set(day, d);
    }
    return d;
  };

  const windows: Window[] = [];
  let session: { reset: number; peak: number; day: string } | null = null;
  const closeSession = () => {
    if (session && session.peak >= AT_LIMIT) dayOf(session.day).sessionHits++;
  };

  for (const { day, reading } of sorted) {
    const [at, five, fiveReset, week, weekReset] = reading;
    const d = dayOf(day);

    if (week != null && weekReset != null) {
      let w = windows.at(-1);
      let added: number;
      if (w && Math.abs(w.reset - weekReset) <= SAME_RESET_SECONDS) {
        added = Math.max(0, week - w.used);
      } else {
        // The first week the Portal sees was already under way: what it had
        // used by then belongs to no day. Later weeks start from zero.
        const first = windows.length === 0;
        w = {
          reset: weekReset,
          used: 0,
          before: first ? week : 0,
          segments: [],
          lastAt: at,
          byDay: new Map(),
        };
        windows.push(w);
        added = first ? 0 : week;
      }
      w.used = week;
      w.lastAt = at;
      w.byDay.set(day, (w.byDay.get(day) ?? 0) + added);
      d.weekAdded += added;
      d.weekEnd = week;
    }

    if (five != null) {
      d.sessionPeak = Math.max(d.sessionPeak ?? 0, five);
      if (fiveReset != null) {
        if (
          !session ||
          Math.abs(session.reset - fiveReset) > SAME_RESET_SECONDS
        ) {
          closeSession();
          session = { reset: fiveReset, peak: five, day };
        } else if (five > session.peak) {
          session.peak = five;
          session.day = day;
        }
      }
    }
  }
  closeSession();

  days.forEach((d) => {
    d.weekAdded = round1(d.weekAdded);
  });
  return {
    days,
    weeks: windows.map(({ byDay, ...w }) => ({
      ...w,
      before: round1(w.before),
      segments: Array.from(byDay.entries())
        .map(([day, added]) => ({ day, added: round1(added) }))
        .sort((a, b) => a.day.localeCompare(b.day)),
    })),
  };
}

/** The limits now, from the last reading: a reset that has passed means 0. */
export function limitsNow(reading: LimitReading | null, nowSeconds: number) {
  if (!reading) return null;
  const [at, five, fiveReset, week, weekReset] = reading;
  const side = (used: number | null, reset: number | null) => {
    if (used == null) return null;
    const over = reset != null && reset <= nowSeconds;
    return { used: over ? 0 : used, reset: over ? null : reset, over };
  };
  return { at, session: side(five, fiveReset), week: side(week, weekReset) };
}
