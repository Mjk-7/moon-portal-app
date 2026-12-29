import dayjs from 'dayjs';

import { googleAccessToken } from './google';
import { growthOf } from './history';
import type { AddonSecret } from './secrets';
import {
  AddonError,
  call,
  genderShares,
  type Identity,
  jsonOf,
  problemOf,
  type ServiceReading,
  topCountries,
} from './service';
import type { AddonChange, AddonProblem, AddonShare } from './types';

/*
 * A YouTube channel's numbers, from Google's own APIs. Server only.
 *
 *   YouTube Data API       the public totals (subscribers, views) of any
 *                          channel, with the portal's key: YOUTUBE_API_KEY
 *   YouTube Analytics API  watch time, countries and gender, only after the
 *                          channel's owner signs in (./connect)
 *
 * These are what YouTube Studio puts first: views, watch time and
 * subscribers, then who is watching.
 *
 * yt-dlp was tried for the public numbers and left out. YouTube's developer
 * policies do not let an app that uses its APIs scrape YouTube or show
 * scraped numbers, it read 11.3 million subscribers as 113, and the Data API
 * gives the same numbers for free.
 */

const DATA_API = 'https://www.googleapis.com/youtube/v3';
const ANALYTICS_API = 'https://youtubeanalytics.googleapis.com/v2/reports';

export const youtubeKey = () => process.env.YOUTUBE_API_KEY?.trim() || null;

/** The portal's key, or the channel owner's sign-in. */
export type YouTubeAuth = { key: string } | { token: string };

type GoogleFailure = {
  error?: {
    status?: string;
    errors?: { reason?: string }[];
    details?: { reason?: string }[];
  };
};

async function youtubeApi<T>(url: URL, auth: YouTubeAuth): Promise<T> {
  const response = await call('YouTube', url, {
    // In a header, so the key never ends up in an address that gets logged.
    headers:
      'key' in auth
        ? { 'X-Goog-Api-Key': auth.key }
        : { Authorization: `Bearer ${auth.token}` },
  });
  if (response.ok) return (await response.json()) as T;

  const failure = (await jsonOf<GoogleFailure>(response))?.error;
  const reasons = [
    failure?.status,
    ...(failure?.errors ?? []).map((e) => e.reason),
    ...(failure?.details ?? []).map((d) => d.reason),
  ]
    .filter(Boolean)
    .join(' ');
  console.error('[addons] youtube', url.pathname, response.status, reasons);

  if (
    response.status === 429 ||
    /quota|rateLimit|RESOURCE_EXHAUSTED/i.test(reasons)
  )
    throw new AddonError(
      'limit',
      'YouTube’s limit for the portal is used up for now. It tries again later.',
    );
  if (/accessNotConfigured|SERVICE_DISABLED/i.test(reasons))
    throw new AddonError(
      'setup',
      `The YouTube ${'key' in auth ? 'Data' : 'Analytics'} API is not switched on in the portal’s Google project yet.`,
    );
  if ('key' in auth)
    throw new AddonError(
      'setup',
      'YouTube did not accept the portal’s key. An admin needs to check it.',
    );
  if (response.status === 403)
    throw new AddonError(
      'auth',
      'The Google account that was connected can’t read this channel’s numbers.',
    );
  throw new AddonError('down', 'YouTube could not give the numbers just now.');
}

/* --------------------------------- channel -------------------------------- */

type Channel = Identity & {
  /** The day it was made, YYYY-MM-DD. */
  since: string;
  /** Null when the channel hides its subscriber count. */
  subscribers: number | null;
  views: number;
};

type ChannelItem = {
  id: string;
  snippet?: {
    title?: string;
    customUrl?: string;
    publishedAt?: string;
    thumbnails?: Record<string, { url?: string } | undefined>;
  };
  statistics?: {
    viewCount?: string;
    subscriberCount?: string;
    hiddenSubscriberCount?: boolean;
  };
};

/** The channels a query finds: by id, by handle, or the signed-in one. */
export async function findChannels(
  query: Record<string, string>,
  auth: YouTubeAuth,
): Promise<Channel[]> {
  const url = new URL(`${DATA_API}/channels`);
  url.search = new URLSearchParams({
    part: 'snippet,statistics',
    ...query,
  }).toString();
  const { items = [] } = await youtubeApi<{ items?: ChannelItem[] }>(url, auth);
  return items.map(({ id, snippet, statistics }) => {
    const handle = snippet?.customUrl?.startsWith('@')
      ? snippet.customUrl
      : null;
    const thumbs = snippet?.thumbnails;
    return {
      externalId: id,
      title: snippet?.title || handle || id,
      handle: handle ?? id,
      url: `https://www.youtube.com/${handle ? encodeURI(handle) : `channel/${id}`}`,
      image: thumbs?.medium?.url ?? thumbs?.default?.url ?? null,
      since: (snippet?.publishedAt ?? '2005-02-14').slice(0, 10),
      subscribers:
        statistics?.hiddenSubscriberCount ||
        statistics?.subscriberCount === undefined
          ? null
          : Number(statistics.subscriberCount),
      views: Number(statistics?.viewCount ?? 0),
    };
  });
}

/** The channel behind an addon's link (see ./links for the shapes of ref). */
export async function channelOf(
  addon: { ref: string; externalId?: string | null },
  auth: YouTubeAuth,
): Promise<Channel> {
  const { ref, externalId } = addon;
  const query: Record<string, string> = externalId
    ? { id: externalId }
    : ref.startsWith('@')
      ? { forHandle: ref }
      : ref.startsWith('user:')
        ? { forUsername: ref.slice('user:'.length) }
        : { id: ref };
  const [channel] = await findChannels(query, auth);
  if (!channel)
    throw new AddonError(
      'not-found',
      'YouTube has no channel at this link. Check that it is right.',
    );
  return channel;
}

/* -------------------------------- analytics ------------------------------- */

type ReportRow = Record<string, string | number>;

async function report(
  channelId: string,
  token: string,
  params: Record<string, string>,
): Promise<ReportRow[]> {
  const url = new URL(ANALYTICS_API);
  url.search = new URLSearchParams({
    ids: `channel==${channelId}`,
    ...params,
  }).toString();
  const { columnHeaders = [], rows = [] } = await youtubeApi<{
    columnHeaders?: { name: string }[];
    rows?: (string | number)[][];
  }>(url, { token });
  return rows.map((row) =>
    Object.fromEntries(columnHeaders.map((h, i) => [h.name, row[i]])),
  );
}

type Analytics = {
  /** Watch time since the channel began, in minutes. */
  minutes: number;
  /** Growth over the latest 28 days YouTube has worked out. */
  minutes28d: AddonChange;
  views28d: AddonChange;
  subscribers28d: AddonChange;
  countries: AddonShare[];
  gender: AddonShare[];
};

/** YouTube takes up to 72 hours to work out a day. */
const SETTLED_DAYS = 3;
const WINDOW_DAYS = 28;

/** Today where YouTube counts its days, YYYY-MM-DD. */
const pacificToday = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
  }).format(new Date());

async function analyticsOf(
  channel: Channel,
  token: string,
): Promise<Analytics> {
  const id = channel.externalId;
  const today = pacificToday();
  const back = (day: string, days: number) =>
    dayjs(day).subtract(days, 'day').format('YYYY-MM-DD');

  const [days, [total]] = await Promise.all([
    report(id, token, {
      startDate: back(today, WINDOW_DAYS + SETTLED_DAYS),
      endDate: today,
      dimensions: 'day',
      metrics:
        'views,estimatedMinutesWatched,subscribersGained,subscribersLost',
      sort: 'day',
    }),
    report(id, token, {
      startDate: channel.since < today ? channel.since : today,
      endDate: today,
      metrics: 'estimatedMinutesWatched',
    }),
  ]);

  // The 28 days end on the last day YouTube has finished. A quiet channel
  // can have no row for a day, so older days count as finished regardless.
  const settled = back(today, SETTLED_DAYS);
  const lastRow = String(days[days.length - 1]?.day ?? '');
  const to = lastRow > settled ? lastRow : settled;
  const from = back(to, WINDOW_DAYS - 1);
  const window = { startDate: from, endDate: to };
  const sum = (key: string) =>
    days
      .filter((r) => String(r.day) >= from && String(r.day) <= to)
      .reduce((all, r) => all + Number(r[key] ?? 0), 0);
  const views = sum('views');

  const [countries, genders] = await Promise.all([
    report(id, token, {
      ...window,
      dimensions: 'country',
      metrics: 'views',
      sort: '-views',
    }),
    report(id, token, {
      ...window,
      dimensions: 'gender',
      metrics: 'viewerPercentage',
    }),
  ]);
  const share = (gender: string) =>
    Number(genders.find((r) => r.gender === gender)?.viewerPercentage ?? 0);

  return {
    minutes: Number(total?.estimatedMinutesWatched ?? 0),
    minutes28d: { value: sum('estimatedMinutesWatched'), from, to },
    views28d: { value: views, from, to },
    subscribers28d: {
      value: sum('subscribersGained') - sum('subscribersLost'),
      from,
      to,
    },
    countries: topCountries(
      countries.map((r) => ({
        code: String(r.country),
        value: Number(r.views),
      })),
      views,
    ),
    gender: genderShares({
      men: share('male'),
      women: share('female'),
      other: share('user_specified'),
    }),
  };
}

/* ---------------------------------- box ----------------------------------- */

/**
 * From 1,000 subscribers on, YouTube rounds the public count down to three
 * digits (12,345 shows as 12,300), so growth comes in steps this big.
 */
const stepOf = (count: number) =>
  count < 1000 ? undefined : 10 ** (Math.floor(Math.log10(count)) - 2);

const hours = (change: AddonChange): AddonChange => ({
  ...change,
  value: change.value / 60,
});

/** Reads everything a channel's box shows. */
export async function readYouTube(
  addon: { ref: string; externalId?: string | null },
  secret: AddonSecret | null,
): Promise<ServiceReading> {
  const key = youtubeKey();
  let token: string | null = null;
  let signedOut = false;
  if (secret)
    try {
      token = await googleAccessToken(secret.token);
    } catch (error) {
      if (!(error instanceof AddonError && error.code === 'auth')) throw error;
      // The owner took the access back: the public numbers are still ours
      // to show, with the portal's key.
      if (!key) throw error;
      signedOut = true;
    }
  if (!key && !token)
    throw new AddonError('setup', 'The portal has no YouTube key yet.');

  const channel = await channelOf(addon, key ? { key } : { token: token! });

  let analytics: Analytics | null = null;
  let problem: AddonProblem | null = null;
  if (token)
    try {
      analytics = await analyticsOf(channel, token);
    } catch (error) {
      const why = problemOf(error);
      // A hiccup keeps the numbers from last time; the rest needs someone
      // to act, so the public ones are shown with the reason.
      if (why.code === 'down' || why.code === 'limit') throw error;
      if (why.code === 'auth') signedOut = true;
      problem = why;
    }

  const { subscribers, views, ...identity } = channel;
  return {
    identity: {
      externalId: identity.externalId,
      title: identity.title,
      handle: identity.handle,
      url: identity.url,
      image: identity.image,
    },
    totals: { views, ...(subscribers !== null && { subscribers }) },
    signedOut,
    problem,
    stats: (readings) => {
      const step = stepOf(subscribers ?? 0);
      const rounded = (change: AddonChange | null) =>
        change && step ? { ...change, step } : change;
      const subs = growthOf(readings, 'subscribers');
      const seen = growthOf(readings, 'views');
      return {
        metrics: [
          {
            key: 'subscribers',
            label: 'Subscribers',
            value: subscribers,
            last48h: rounded(subs.last48h),
            last28d: analytics?.subscribers28d ?? rounded(subs.last28d),
            ...(subscribers === null
              ? { note: 'This channel hides its subscriber count.' }
              : step && {
                  note: 'YouTube rounds public subscriber counts to three digits.',
                }),
          },
          {
            key: 'views',
            label: 'Views',
            value: views,
            last48h: seen.last48h,
            last28d: analytics?.views28d ?? seen.last28d,
          },
          {
            key: 'watchTime',
            label: 'Watch hours',
            value: analytics ? analytics.minutes / 60 : null,
            last28d: analytics && hours(analytics.minutes28d),
            locked: !analytics,
            note: analytics
              ? 'YouTube gives watch time 2 to 3 days late, so there is no 48-hour number.'
              : 'Only the channel’s owner can see this, so they need to connect it.',
          },
        ],
        ...(analytics && {
          countries: analytics.countries,
          gender: analytics.gender,
          audience: 'Viewers, last 28 days',
        }),
      };
    },
  };
}
