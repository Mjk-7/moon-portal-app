import type { Reading } from './history';
import type { AddonSecret } from './secrets';
import type {
  AddonProblem,
  AddonProblemCode,
  AddonShare,
  AddonStats,
} from './types';

/*
 * What YouTube, GitHub and Instagram have in common: how they are called,
 * how they fail and what reading one gives back. Server only.
 */

/**
 * Something went wrong in a way worth telling people about. The message is
 * shown in the box, so it is plain and never holds a key, token or address.
 */
export class AddonError extends Error {
  constructor(
    public code: AddonProblemCode,
    message: string,
  ) {
    super(message);
  }
}

export const problemOf = (error: unknown): AddonProblem =>
  error instanceof AddonError
    ? { code: error.code, message: error.message }
    : { code: 'down', message: 'Something went wrong reading the numbers.' };

const TIMEOUT_MS = 10_000;

/** `fetch` with a time limit; the service being down is an AddonError. */
export async function call(
  service: string,
  url: string | URL,
  init: RequestInit = {},
): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    // Not the address: Instagram wants its secret in there.
    const { name, cause } = error as Error & { cause?: { code?: string } };
    console.error('[addons] no answer from', service, name, cause?.code ?? '');
    throw new AddonError('down', `${service} could not be reached just now.`);
  }
  if (response.status >= 500)
    throw new AddonError('down', `${service} is having trouble right now.`);
  return response;
}

/** A response's JSON, or null when it is not JSON. */
export const jsonOf = async <T>(response: Response): Promise<T | null> => {
  try {
    return (await response.json()) as T;
  } catch {
    return null;
  }
};

/** What an addon is: found when it is added, and kept up to date after. */
export type Identity = {
  /** The service's own id for it, which stays when its name changes. */
  externalId: string;
  title: string;
  handle: string;
  url: string;
  image: string | null;
};

/** What reading a service gives back. */
export type ServiceReading = {
  identity: Identity;
  /** Running totals to keep, to work out later how much they grew. */
  totals: Record<string, number>;
  /** The box's numbers, given the totals kept so far (these included). */
  stats: (readings: Reading[]) => AddonStats;
  /** A renewed token, to store in place of the old one. */
  secret?: AddonSecret;
  /** The owner's sign-in ended, so only the public numbers were read. */
  signedOut?: boolean;
  /** What did not work, when the rest did. */
  problem?: AddonProblem | null;
};

const regions = new Intl.DisplayNames(['en'], { type: 'region' });

/** "IN" → "India". */
export const countryName = (code: string) => {
  try {
    return regions.of(code) ?? code;
  } catch {
    return code;
  }
};

/** Countries shown in a box; more would not fit at a glance. */
const TOP_COUNTRIES = 3;

/** YouTube's code for viewers it can't place. */
const UNKNOWN = 'ZZ';

/** The biggest countries as shares of `total`. */
export const topCountries = (
  rows: { code: string; value: number }[],
  total: number,
): AddonShare[] =>
  total > 0
    ? rows
        .filter((r) => r.value > 0 && r.code !== UNKNOWN)
        .sort((a, b) => b.value - a.value)
        .slice(0, TOP_COUNTRIES)
        .map((r) => ({
          key: r.code,
          label: countryName(r.code),
          percent: (r.value / total) * 100,
        }))
    : [];

/** Men, women and others as shares, always in this order. */
export const genderShares = (percent: {
  men: number;
  women: number;
  other: number;
}): AddonShare[] =>
  [
    { key: 'men', label: 'Men', percent: percent.men },
    { key: 'women', label: 'Women', percent: percent.women },
    { key: 'other', label: 'Other', percent: percent.other },
  ].filter((s) => s.percent > 0);
