import { AddonError, call } from './service';

/*
 * How GitHub's API is asked, and what its failures mean. Server only.
 */

const API = 'https://api.github.com';

/** The token to ask with, and whether it came from connecting this repo. */
export type GitHubAuth = { token: string; connected?: boolean } | null;

export const GITHUB_NOT_FOUND =
  'GitHub can’t show this repo. It may be private, or the link may be wrong.';

export const GITHUB_ENDED = 'GitHub no longer lets the portal read this repo.';

/** One call to GitHub's API. A failure becomes an AddonError. */
export async function githubApi(
  path: string,
  auth: GitHubAuth,
  {
    allow = [],
    ...init
  }: Pick<RequestInit, 'method' | 'body'> & {
    /** Statuses that are an answer here rather than a failure. */
    allow?: number[];
  } = {},
): Promise<Response> {
  const response = await call('GitHub', `${API}${path}`, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'portal-kpi-addons',
      ...(auth && { Authorization: `Bearer ${auth.token}` }),
    },
  });
  if (response.ok || allow.includes(response.status)) return response;
  if (
    response.status === 429 ||
    (response.status === 403 &&
      (response.headers.get('x-ratelimit-remaining') === '0' ||
        response.headers.has('retry-after')))
  )
    throw new AddonError(
      'limit',
      'GitHub’s limit is used up for now. It tries again within the hour.',
    );
  console.error('[addons] github', path.split('?')[0], response.status);
  if (response.status === 404 || response.status === 451)
    throw new AddonError('not-found', GITHUB_NOT_FOUND);
  if (response.status === 401 && auth)
    throw auth.connected
      ? new AddonError('auth', GITHUB_ENDED)
      : new AddonError(
          'setup',
          'GitHub did not accept the portal’s keys. An admin needs to check them.',
        );
  // 422 is what a search says about a repo it may not look into.
  if (auth?.connected && (response.status === 403 || response.status === 422))
    throw new AddonError(
      'setup',
      'The portal’s GitHub app may not read everything it needs: Contents and Pull requests, read-only.',
    );
  throw new AddonError('down', 'GitHub could not give the numbers just now.');
}
