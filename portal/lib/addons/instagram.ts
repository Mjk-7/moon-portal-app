import { growthOf } from './history';
import {
  instagramLookupReady,
  isMetaLimit,
  type MetaFailure,
  readPublicInstagram,
} from './instagramPublic';
import type { AddonSecret } from './secrets';
import {
  AddonError,
  call,
  genderShares,
  type Identity,
  jsonOf,
  type ServiceReading,
  topCountries,
} from './service';
import type { AddonShare } from './types';

/*
 * An Instagram account's numbers. Server only. Followers, posts and what a
 * post gets are public (./instagramPublic). This is the rest, from Meta's
 * "Instagram API with Instagram Login": total views, reach and who follows
 * it, only after the account's owner signs in (./connect). Both only work for
 * professional accounts (Business or Creator).
 *
 *   INSTAGRAM_APP_ID, INSTAGRAM_APP_SECRET  from the Meta app's "API setup
 *   with Instagram login", with <portal>/api/addons/callback/instagram as a
 *   redirect address. Without Meta's review the app only works for accounts
 *   added to it, which is enough for a company's own.
 *
 * A sign-in lasts 60 days and is renewed long before that by the daily job.
 */

const GRAPH = 'https://graph.instagram.com';
const VERSION = 'v27.0';

const SCOPES = [
  'instagram_business_basic',
  'instagram_business_manage_insights',
];

const app = () => {
  const id = process.env.INSTAGRAM_APP_ID?.trim();
  const secret = process.env.INSTAGRAM_APP_SECRET?.trim();
  return id && secret ? { id, secret } : null;
};

export const instagramSignInReady = () => !!app();

const appOrThrow = () => {
  const found = app();
  if (!found)
    throw new AddonError(
      'setup',
      'Instagram sign-in is not set up on the portal yet.',
    );
  return found;
};

/** Meta's guides show some answers inside `data`; they also come without. */
const unwrapped = <T extends object>(answer: T & { data?: T[] }): T =>
  answer.data?.[0] ?? answer;

/** A GET to Instagram's API with the token in a header, not the address. */
async function graph<T>(
  path: string,
  params: Record<string, string>,
  token: string,
): Promise<T> {
  const response = await call(
    'Instagram',
    `${GRAPH}${path}?${new URLSearchParams(params)}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (response.ok) return (await response.json()) as T;
  const code = (await jsonOf<MetaFailure>(response))?.error?.code;
  console.error('[addons] instagram', path, response.status, code);
  if (code === 190)
    throw new AddonError('auth', 'The Instagram sign-in ended.');
  if (isMetaLimit(response.status, code))
    throw new AddonError(
      'limit',
      'Instagram’s limit is used up for now. It tries again later.',
    );
  if (code === 10 || (code && code >= 200 && code < 300))
    throw new AddonError(
      'setup',
      'Instagram did not let the portal read these numbers. Connect it again and allow everything asked for.',
    );
  throw new AddonError(
    'down',
    'Instagram could not give the numbers just now.',
  );
}

/* --------------------------------- sign-in -------------------------------- */

/** Instagram's page where the owner allows the portal to read the numbers. */
export function instagramSignInUrl(redirectUri: string, state: string) {
  const url = new URL('https://www.instagram.com/oauth/authorize');
  url.search = new URLSearchParams({
    client_id: appOrThrow().id,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPES.join(','),
    state,
    // Ask who it is, even when the browser is signed in to some account.
    force_reauth: 'true',
  }).toString();
  return url.toString();
}

type CodeAnswer = {
  access_token?: string;
  permissions?: string | string[];
};

/** Swaps the code Instagram sent back for a 60-day sign-in. */
export async function finishInstagramSignIn(code: string, redirectUri: string) {
  const { id, secret } = appOrThrow();
  const first = await call(
    'Instagram',
    'https://api.instagram.com/oauth/access_token',
    {
      method: 'POST',
      body: new URLSearchParams({
        client_id: id,
        client_secret: secret,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
        code,
      }),
    },
  );
  const answer = unwrapped((await jsonOf<CodeAnswer>(first)) ?? {});
  if (!first.ok || !answer.access_token) {
    console.error('[addons] instagram code', first.status);
    throw new AddonError('down', 'Instagram could not check the sign-in.');
  }
  const allowed = String(answer.permissions ?? '');

  const long = await call(
    'Instagram',
    `${GRAPH}/access_token?${new URLSearchParams({
      grant_type: 'ig_exchange_token',
      client_secret: secret,
      access_token: answer.access_token,
    })}`,
  );
  const token = (await jsonOf<{ access_token?: string }>(long))?.access_token;
  if (!long.ok || !token) {
    console.error('[addons] instagram token', long.status);
    throw new AddonError('down', 'Instagram could not finish the sign-in.');
  }
  return {
    secret: { token, since: new Date().toISOString() } satisfies AddonSecret,
    allowedAll: SCOPES.every((scope) => allowed.includes(scope)),
  };
}

const DAY = 86_400_000;
/** Renewed weekly: Instagram allows it from a day old until day 60. */
const RENEW_AFTER = 7 * DAY;

/** A renewed token when it is time for one, else nothing. */
async function renewed(secret: AddonSecret): Promise<AddonSecret | undefined> {
  const age = Date.now() - Date.parse(secret.since ?? '');
  if (age < RENEW_AFTER) return undefined;
  try {
    const response = await call(
      'Instagram',
      `${GRAPH}/refresh_access_token?${new URLSearchParams({
        grant_type: 'ig_refresh_token',
        access_token: secret.token,
      })}`,
    );
    const token = (await jsonOf<{ access_token?: string }>(response))
      ?.access_token;
    if (response.ok && token) return { token, since: new Date().toISOString() };
    console.error('[addons] instagram renew', response.status);
  } catch {
    // The old one still works for weeks; the next run tries again.
  }
  return undefined;
}

/* --------------------------------- account -------------------------------- */

type Account = Identity & { followers: number };

/** The account a token belongs to. */
export async function accountOf(token: string): Promise<Account> {
  const me = unwrapped(
    await graph<{
      user_id: string | number;
      username: string;
      name?: string;
      profile_picture_url?: string;
      followers_count?: number;
    }>(
      `/${VERSION}/me`,
      { fields: 'user_id,username,name,profile_picture_url,followers_count' },
      token,
    ),
  );
  return {
    externalId: String(me.user_id),
    title: me.name || me.username,
    handle: `@${me.username}`,
    url: `https://www.instagram.com/${me.username}/`,
    image: me.profile_picture_url ?? null,
    followers: me.followers_count ?? 0,
  };
}

type Insight = {
  name: string;
  total_value?: {
    value?: number;
    breakdowns?: {
      results?: { dimension_values: string[]; value: number }[];
    }[];
  };
};

/** Followers by country or gender: "IN" → 1200. Empty under 100 followers. */
async function followersBy(
  account: Account,
  breakdown: 'country' | 'gender',
  token: string,
) {
  if (account.followers < 100) return [];
  const { data = [] } = await graph<{ data?: Insight[] }>(
    `/${VERSION}/${account.externalId}/insights`,
    {
      metric: 'follower_demographics',
      period: 'lifetime',
      metric_type: 'total_value',
      breakdown,
    },
    token,
  );
  return (data[0]?.total_value?.breakdowns?.[0]?.results ?? []).map((r) => ({
    code: r.dimension_values[0],
    value: r.value,
  }));
}

/** Reads what a box shows of an account its owner connected. */
async function readConnected(secret: AddonSecret): Promise<ServiceReading> {
  const fresh = await renewed(secret);
  const { token } = fresh ?? secret;
  const account = await accountOf(token);

  const to = new Date();
  const from = new Date(to.getTime() - 28 * DAY);
  const [{ data: insights = [] }, countries, genders] = await Promise.all([
    graph<{ data?: Insight[] }>(
      `/${VERSION}/${account.externalId}/insights`,
      {
        metric: 'views,reach',
        period: 'day',
        metric_type: 'total_value',
        since: String(Math.floor(from.getTime() / 1000)),
        until: String(Math.floor(to.getTime() / 1000)),
      },
      token,
    ),
    followersBy(account, 'country', token),
    followersBy(account, 'gender', token),
  ]);
  const total = (rows: { value: number }[]) =>
    rows.reduce((sum, r) => sum + r.value, 0);
  const insight = (name: string) =>
    insights.find((i) => i.name === name)?.total_value?.value ?? null;
  const gender = (code: string) =>
    total(genders.filter((r) => r.code === code)) *
    (100 / (total(genders) || 1));
  const shares: { countries: AddonShare[]; gender: AddonShare[] } = {
    countries: topCountries(countries, total(countries)),
    gender: genderShares({
      men: gender('M'),
      women: gender('F'),
      other: gender('U'),
    }),
  };

  const { followers, ...identity } = account;
  const late = 'Instagram can be up to 48 hours late with this number.';
  return {
    identity,
    totals: { followers },
    ...(fresh && { secret: fresh }),
    stats: (readings) => ({
      metrics: [
        {
          key: 'followers',
          label: 'Followers',
          value: followers,
          ...growthOf(readings, 'followers'),
        },
        {
          key: 'views',
          label: 'Views',
          value: insight('views'),
          period: 'last 28 days',
          note: late,
        },
        {
          key: 'reach',
          label: 'Reach',
          value: insight('reach'),
          period: 'last 28 days',
          note: `How many different people saw something of it. ${late}`,
        },
      ],
      ...shares,
      audience: 'Followers',
    }),
  };
}

/** Reads everything an account's box shows. */
export async function readInstagram(
  addon: { handle: string },
  secret: AddonSecret | null,
): Promise<ServiceReading> {
  if (!secret) return readPublicInstagram(addon);
  try {
    return await readConnected(secret);
  } catch (error) {
    const ended = error instanceof AddonError && error.code === 'auth';
    if (!ended || !instagramLookupReady()) throw error;
    // The owner took the access back: what is public can still be shown.
    return { ...(await readPublicInstagram(addon)), signedOut: true };
  }
}
