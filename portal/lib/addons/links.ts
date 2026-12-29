import type { AddonType } from './types';

/*
 * Reads the link someone pastes when adding a box, in any of the shapes
 * people copy it in. The form checks it as they type and the server checks
 * it again. Only the parts named here ever go into a request, so a link can
 * not send the server anywhere else.
 */

export type AddonTarget = {
  /** The same for every way of writing the link, to spot doubles. */
  ref: string;
  /** How the box shows it: "@channel", "owner/repo". */
  handle: string;
  url: string;
};

export type LinkResult =
  | { target: AddonTarget; error?: undefined }
  | { target?: undefined; error: string };

const bad = (error: string): LinkResult => ({ error });

const asUrl = (text: string): URL | null => {
  try {
    return new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
};

/** The parts of the path, decoded: "/@name/videos" → ["@name", "videos"]. */
const pathParts = (url: URL): string[] =>
  url.pathname
    .split('/')
    .filter(Boolean)
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    });

const isHost = (url: URL, domain: string) =>
  url.hostname === domain || url.hostname.endsWith(`.${domain}`);

/* --------------------------------- YouTube -------------------------------- */

/** Handles can use letters of any alphabet. */
const HANDLE = new RegExp('^@[\\p{L}\\p{M}\\p{N}._·-]{1,60}$', 'u');
const CHANNEL_ID = /^UC[\w-]{22}$/;
const USERNAME = /^[\w-]{1,60}$/;

const YOUTUBE_HELP =
  'Use the channel’s own address, like https://www.youtube.com/@yourchannel.';

const channelById = (id: string): LinkResult => ({
  target: {
    ref: id,
    handle: id,
    url: `https://www.youtube.com/channel/${id}`,
  },
});

const channelByHandle = (handle: string): LinkResult => ({
  target: {
    ref: handle.toLowerCase(),
    handle,
    url: `https://www.youtube.com/${encodeURI(handle)}`,
  },
});

function youtube(text: string): LinkResult {
  if (HANDLE.test(text)) return channelByHandle(text);
  if (CHANNEL_ID.test(text)) return channelById(text);

  const url = asUrl(text);
  if (url && isHost(url, 'youtu.be'))
    return bad(`That is a link to a video. ${YOUTUBE_HELP}`);
  if (!url || !isHost(url, 'youtube.com')) return bad(YOUTUBE_HELP);

  const [first = '', second = ''] = pathParts(url);
  if (HANDLE.test(first)) return channelByHandle(first);
  if (first === 'channel' && CHANNEL_ID.test(second))
    return channelById(second);
  // The oldest kind of address; YouTube still looks these up by name.
  if (first === 'user' && USERNAME.test(second))
    return {
      target: {
        ref: `user:${second.toLowerCase()}`,
        handle: second,
        url: `https://www.youtube.com/user/${second}`,
      },
    };
  if (['watch', 'shorts', 'live', 'playlist', 'embed'].includes(first))
    return bad(`That is a link to a video. ${YOUTUBE_HELP}`);
  // YouTube has no way to look up /c/name, and guessing could pick someone
  // else's channel.
  return bad(YOUTUBE_HELP);
}

/* --------------------------------- GitHub --------------------------------- */

const OWNER = /^[a-z\d][\w-]{0,38}$/i;
const REPO = /^[\w.-]{1,100}$/;

function github(text: string): LinkResult {
  const help = 'Use the repo’s address, like https://github.com/owner/repo.';
  const link = text.replace(/^(ssh:\/\/)?git@github\.com[:/]/i, 'github.com/');
  const short = link.split('/');
  let owner = '';
  let name = '';
  // "owner/repo" on its own; a web address has a dot in its first part.
  if (short.length === 2 && OWNER.test(short[0])) [owner, name] = short;
  else {
    const url = asUrl(link);
    if (!url || !isHost(url, 'github.com')) return bad(help);
    [owner = '', name = ''] = pathParts(url);
    if (owner && !name)
      return bad(`That is an account, not one of its repos. ${help}`);
  }
  const repo = name.replace(/\.git$/i, '');
  if (!OWNER.test(owner) || !REPO.test(repo) || /^\.+$/.test(repo))
    return bad(help);
  return {
    target: {
      ref: `${owner}/${repo}`.toLowerCase(),
      handle: `${owner}/${repo}`,
      url: `https://github.com/${owner}/${repo}`,
    },
  };
}

/* -------------------------------- Instagram ------------------------------- */

const IG_NAME = /^[a-z\d._]{1,30}$/i;
/** First parts of Instagram addresses that are not somebody's name. */
const IG_PAGES = [
  'p',
  'reel',
  'reels',
  'tv',
  'stories',
  'explore',
  'accounts',
  'direct',
];

function instagram(text: string): LinkResult {
  const help =
    'Use the profile’s address, like https://www.instagram.com/yourname.';
  let name = text.replace(/^@/, '');
  if (!IG_NAME.test(name) || /^(www\.)?instagram\.com$/i.test(name)) {
    const url = asUrl(text);
    if (!url || !isHost(url, 'instagram.com')) return bad(help);
    name = (pathParts(url)[0] ?? '').replace(/^@/, '');
    if (IG_PAGES.includes(name.toLowerCase()))
      return bad(`That is not a profile. ${help}`);
  }
  if (!IG_NAME.test(name)) return bad(help);
  return {
    target: {
      ref: name.toLowerCase(),
      handle: `@${name}`,
      url: `https://www.instagram.com/${name}/`,
    },
  };
}

const READERS: Record<AddonType, (text: string) => LinkResult> = {
  YOUTUBE: youtube,
  GITHUB: github,
  INSTAGRAM: instagram,
};

/** What a pasted link points at, or what is wrong with it. */
export function readAddonLink(type: AddonType, value: unknown): LinkResult {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return bad('Paste the link first.');
  if (text.length > 300) return bad('That link is too long.');
  return READERS[type](text);
}
