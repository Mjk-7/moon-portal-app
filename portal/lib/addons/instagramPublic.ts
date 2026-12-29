import { growthOf } from './history';
import {
  AddonError,
  call,
  type Identity,
  jsonOf,
  type ServiceReading,
} from './service';

/*
 * What Meta tells about any professional Instagram account from its username
 * alone, called Business Discovery. Server only. Nobody has to own or connect
 * the account that is looked up, but Meta only answers through a professional
 * account of our own that is linked to a Facebook Page:
 *
 *   INSTAGRAM_LOOKUP_ID     that account's Instagram user id
 *   INSTAGRAM_LOOKUP_TOKEN  a long-lived Page access token for its Page, with
 *   instagram_basic, instagram_manage_insights and pages_read_engagement
 *
 * An account's total views, its reach and who follows it are not public;
 * those come after its owner connects it (./instagram).
 */

const GRAPH = 'https://graph.facebook.com/v27.0';

/** Posts the averages are about: enough to be fair, and one question. */
const POSTS = 25;

const lookup = () => {
  const id = process.env.INSTAGRAM_LOOKUP_ID?.trim();
  const token = process.env.INSTAGRAM_LOOKUP_TOKEN?.trim();
  return id && token ? { id, token } : null;
};

export const instagramLookupReady = () => !!lookup();

export type MetaFailure = {
  error?: { code?: number; error_subcode?: number };
};

/** Meta's codes for having asked too much. */
export const isMetaLimit = (status: number, code?: number) =>
  status === 429 || [4, 17, 32, 613].includes(code ?? 0);

type Post = {
  like_count?: number;
  comments_count?: number;
  /** Only reels have it. */
  view_count?: number;
};

type Found = {
  id: string;
  username?: string;
  followers_count?: number;
  media_count?: number;
  media?: { data?: Post[] };
};

type PublicAccount = Identity & {
  followers: number;
  posts: number;
  latest: Post[];
};

/** Looks an account up by its "@username". */
export async function publicAccountOf(handle: string): Promise<PublicAccount> {
  const own = lookup();
  if (!own)
    throw new AddonError('setup', 'The portal has no Instagram keys yet.');
  const username = handle.replace(/^@/, '');
  const fields = `id,username,followers_count,media_count,media.limit(${POSTS}){like_count,comments_count,view_count}`;
  const response = await call(
    'Instagram',
    `${GRAPH}/${encodeURIComponent(own.id)}?${new URLSearchParams({
      fields: `business_discovery.username(${username}){${fields}}`,
    })}`,
    // In a header, so the token never ends up in an address that gets logged.
    { headers: { Authorization: `Bearer ${own.token}` } },
  );
  const answer = await jsonOf<{ business_discovery?: Found } & MetaFailure>(
    response,
  );
  const found = answer?.business_discovery;
  if (!response.ok || !found) {
    const { code, error_subcode: subcode } = answer?.error ?? {};
    console.error(
      '[addons] instagram lookup',
      response.status,
      code ?? '',
      subcode ?? '',
    );
    if (isMetaLimit(response.status, code))
      throw new AddonError(
        'limit',
        'Instagram’s limit is used up for now. It tries again later.',
      );
    if (code === 110 || subcode === 2207013)
      throw new AddonError(
        'not-found',
        'Instagram can’t find a professional account (Business or Creator) with this name. It may be a personal one, or misspelled.',
      );
    if (code === 190 || code === 10 || (code && code >= 200 && code < 300))
      throw new AddonError(
        'setup',
        'Instagram did not accept the portal’s keys. An admin needs to renew them.',
      );
    throw new AddonError(
      'down',
      'Instagram could not give the numbers just now.',
    );
  }
  const name = found.username || username;
  return {
    externalId: found.id,
    title: `@${name}`,
    handle: `@${name}`,
    url: `https://www.instagram.com/${name}/`,
    image: null,
    followers: found.followers_count ?? 0,
    posts: found.media_count ?? 0,
    latest: found.media?.data ?? [],
  };
}

/** The average of what the posts say; null when none of them says it. */
const average = (posts: Post[], key: keyof Post) => {
  const values = posts.flatMap((p) => p[key] ?? []);
  return values.length
    ? Math.round(values.reduce((sum, v) => sum + v, 0) / values.length)
    : null;
};

const short = new Intl.NumberFormat('en-US', {
  notation: 'compact',
  maximumSignificantDigits: 3,
});

/** Reads what a box shows of an account nobody connected. */
export async function readPublicInstagram(addon: {
  handle: string;
}): Promise<ServiceReading> {
  const { followers, posts, latest, ...identity } = await publicAccountOf(
    addon.handle,
  );
  const likes = average(latest, 'like_count');
  const comments = average(latest, 'comments_count');
  const reelViews = average(latest, 'view_count');
  // An account that posts only pictures has no views to show.
  const likesInstead = reelViews === null && likes !== null;
  return {
    identity,
    totals: { followers, posts },
    stats: (readings) => ({
      metrics: [
        {
          key: 'followers',
          label: 'Followers',
          value: followers,
          ...growthOf(readings, 'followers'),
        },
        {
          key: 'posts',
          label: 'Posts',
          value: posts,
          ...growthOf(readings, 'posts'),
        },
        likesInstead
          ? {
              key: 'likes',
              label: 'Likes per post',
              value: likes,
              period: 'on average',
              note: `Its last ${POSTS} posts, with no reels among them.`,
            }
          : {
              key: 'reelViews',
              label: 'Views per reel',
              value: reelViews,
              period: 'on average',
              note: `The reels among its last ${POSTS} posts. Instagram gives no views for other posts.`,
            },
      ],
      facts: [
        ...(likes === null || likesInstead
          ? []
          : [`${short.format(likes)} likes per post`]),
        ...(comments === null
          ? []
          : [`${short.format(comments)} comments per post`]),
      ],
    }),
  };
}
