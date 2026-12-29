/*
 * Addons on a project's KPI tab: boxes its leads add to show the numbers of
 * a YouTube channel, a GitHub repo or an Instagram account. A project can
 * have several of each. Shared by the server and the browser, so nothing
 * secret belongs here.
 */

export const ADDON_TYPES = ['YOUTUBE', 'GITHUB', 'INSTAGRAM'] as const;

export type AddonType = (typeof ADDON_TYPES)[number];

export const isAddonType = (value: unknown): value is AddonType =>
  ADDON_TYPES.includes(value as AddonType);

/** What the add menu and its form say about each kind. */
export const ADDON_META: Record<
  AddonType,
  {
    name: string;
    /** "Add a YouTube channel". */
    addTitle: string;
    linkLabel: string;
    placeholder: string;
    hint: string;
  }
> = {
  YOUTUBE: {
    name: 'YouTube',
    addTitle: 'Add a YouTube channel',
    linkLabel: 'Channel link',
    placeholder: 'https://www.youtube.com/@yourchannel',
    hint: 'Open the channel on YouTube and copy its address.',
  },
  GITHUB: {
    name: 'GitHub',
    addTitle: 'Add a GitHub repo',
    linkLabel: 'Repo link',
    placeholder: 'https://github.com/owner/repo',
    hint: 'Open the repo on GitHub and copy its address. A private one asks you to connect GitHub next.',
  },
  INSTAGRAM: {
    name: 'Instagram',
    addTitle: 'Add an Instagram account',
    linkLabel: 'Username or profile link',
    placeholder: '@yourname',
    hint: 'It has to be a professional account (Business or Creator). Switching is free, in Instagram’s settings.',
  },
};

/** How much a number grew over a stretch of time. */
export type AddonChange = {
  value: number;
  /** Where the stretch starts and ends: a day (YYYY-MM-DD) or a time. */
  from: string;
  to: string;
  /** Set when the source rounds the number: the smallest change it shows. */
  step?: number;
};

export type AddonMetric = {
  key: string;
  label: string;
  /** Null when there is no number to show (see `note`). */
  value: number | null;
  /** What the number covers, when it is not everything so far. */
  period?: string;
  /** Growth over the last 48 hours and 28 days; null until it is known. */
  last48h?: AddonChange | null;
  last28d?: AddonChange | null;
  /** Shows a lock: it needs the account's owner to connect it. */
  locked?: boolean;
  /** A line of explanation, shown on hover. */
  note?: string;
};

export type AddonShare = { key: string; label: string; percent: number };

/** Everything a box shows, worked out on the server when it is read. */
export type AddonStats = {
  metrics: AddonMetric[];
  /** Where people are, the biggest first. Empty when there are too few. */
  countries?: AddonShare[] | null;
  gender?: AddonShare[] | null;
  /** Whom the two above are about, e.g. "Viewers, last 28 days". */
  audience?: string;
  /** Small facts under the numbers, e.g. "12 open issues". */
  facts?: string[];
};

export type AddonProblemCode =
  /** The portal's own key is missing, wrong or not allowed to do this. */
  | 'setup'
  /** The link points at nothing (any more), or at something private. */
  | 'not-found'
  /** The sign-in stopped working. */
  | 'auth'
  /** The service's limit for now is used up. */
  | 'limit'
  /** The service could not be reached, or answered with an error. */
  | 'down';

export type AddonProblem = { code: AddonProblemCode; message: string };

export type AddonConnection = 'NONE' | 'ON' | 'EXPIRED';

/** An addon as the browser gets it. Never holds a key or token. */
export type AddonView = {
  id: string;
  type: AddonType;
  /** The name a lead gave it, else what the service calls it. */
  title: string;
  /** "@channel", "owner/repo". */
  handle: string;
  url: string;
  image: string | null;
  connection: AddonConnection;
  /**
   * What stands between the box and (more of) its numbers: someone who may
   * see them signing in (again), or a key the portal does not have yet.
   */
  needs: 'CONNECT' | 'RECONNECT' | 'KEY' | null;
  /** Whether any numbers can be read as things stand. */
  readable: boolean;
  stats: AddonStats | null;
  statsAt: string | null;
  problem: AddonProblem | null;
  /** Its numbers are old enough to ask for again. */
  due: boolean;
};

/**
 * How connecting an account ended, as `?addon=` on the way back to the
 * project's KPI tab.
 */
export const CONNECT_RESULTS = {
  connected: 'Connected. The numbers are on their way.',
  denied: 'Nothing was connected: the sign-in was cancelled.',
  expired: 'That took too long. Press Connect and try again.',
  'wrong-account':
    'That account is not the one in this box. Sign in with the account that owns it.',
  'missing-access':
    'Some boxes were left unticked, so the numbers can’t be read. Connect again and allow everything asked for.',
  'no-repo':
    'GitHub did not give the portal this repo. Connect again with an account that can open it, and pick the repo on GitHub’s page.',
  requested:
    'The owner of that GitHub organization was asked to allow it. Press Connect again once they have.',
  failed: 'The sign-in did not work. Try again in a minute.',
} as const;

export type ConnectResult = keyof typeof CONNECT_RESULTS;
