import { createPrivateKey } from 'crypto';
import { SignJWT } from 'jose';

import { GITHUB_ENDED, githubApi, type GitHubAuth } from './githubApi';
import { challengeOf, verifierOf } from './secrets';
import { AddonError, call, jsonOf } from './service';

/*
 * Connecting a private GitHub repo, through the portal's own GitHub App.
 * Server only.
 *
 * Someone who can open the repo signs in at GitHub and picks the repos the
 * app may read. Their sign-in is only used to check that they can open this
 * one, and is not kept. What is kept is the number of the installation; each
 * reading asks GitHub for a token that lasts an hour, can only read, and
 * only this repo.
 *
 *   ADDONS_GITHUB_CLIENT_ID, ADDONS_GITHUB_CLIENT_SECRET,
 *   ADDONS_GITHUB_PRIVATE_KEY  of a GitHub App that may read Contents and
 *   Pull requests, with <portal>/api/addons/callback/github as its callback
 *   and its setup address.
 */

const app = () => {
  const id = process.env.ADDONS_GITHUB_CLIENT_ID?.trim();
  const secret = process.env.ADDONS_GITHUB_CLIENT_SECRET?.trim();
  // Some places only keep settings of one line, with \n for the line ends.
  const key = process.env.ADDONS_GITHUB_PRIVATE_KEY?.replace(
    /\\n/g,
    '\n',
  ).trim();
  return id && secret && key ? { id, secret, key } : null;
};

export const githubAppReady = () => !!app();

const appOrThrow = () => {
  const found = app();
  if (!found)
    throw new AddonError('setup', 'GitHub is not set up on the portal yet.');
  return found;
};

/** What the app proves itself with, for a few minutes. */
async function asApp(): Promise<GitHubAuth> {
  const { id, key } = appOrThrow();
  const now = Math.floor(Date.now() / 1000);
  try {
    const token = await new SignJWT()
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuer(id)
      // A minute back, in case the clocks differ.
      .setIssuedAt(now - 60)
      .setExpirationTime(now + 5 * 60)
      .sign(createPrivateKey(key));
    return { token };
  } catch {
    throw new AddonError(
      'setup',
      'The portal’s GitHub key can’t be used. An admin needs to check it.',
    );
  }
}

/* --------------------------------- sign-in -------------------------------- */

/** GitHub's page to sign in on. */
export function githubSignInUrl(redirectUri: string, state: string): string {
  const url = new URL('https://github.com/login/oauth/authorize');
  url.search = new URLSearchParams({
    client_id: appOrThrow().id,
    redirect_uri: redirectUri,
    state,
    code_challenge: challengeOf(verifierOf(state)),
    code_challenge_method: 'S256',
  }).toString();
  return url.toString();
}

/** GitHub's page to pick the repos the app may read. */
export async function githubInstallUrl(state: string): Promise<string> {
  const mine = await jsonOf<{ html_url: string }>(
    await githubApi('/app', await asApp()),
  );
  return `${mine!.html_url}/installations/new?${new URLSearchParams({ state })}`;
}

/** Swaps the code GitHub sent back for the person's own short sign-in. */
export async function finishGitHubSignIn(
  code: string,
  redirectUri: string,
  state: string,
): Promise<GitHubAuth> {
  const { id, secret } = appOrThrow();
  const response = await call(
    'GitHub',
    'https://github.com/login/oauth/access_token',
    {
      method: 'POST',
      headers: { Accept: 'application/json' },
      body: new URLSearchParams({
        client_id: id,
        client_secret: secret,
        code,
        redirect_uri: redirectUri,
        code_verifier: verifierOf(state),
      }),
    },
  );
  const answer = await jsonOf<{ access_token?: string; error?: string }>(
    response,
  );
  if (!response.ok || !answer?.access_token) {
    console.error('[addons] github code', response.status, answer?.error);
    throw new AddonError('down', 'GitHub could not check the sign-in.');
  }
  return { token: answer.access_token, connected: true };
}

/* ------------------------------- installation ----------------------------- */

/** The app's installation that covers a repo, or null when there is none. */
export async function installationOf(fullName: string): Promise<string | null> {
  const response = await githubApi(
    `/repos/${fullName}/installation`,
    await asApp(),
    { allow: [404] },
  );
  if (!response.ok) return null;
  return String((await jsonOf<{ id: number }>(response))!.id);
}

/** An hour's read-only token for one repo of an installation. */
export async function installationToken(
  installation: string,
  repoId: string,
): Promise<GitHubAuth> {
  const response = await githubApi(
    `/app/installations/${installation}/access_tokens`,
    await asApp(),
    {
      method: 'POST',
      body: JSON.stringify({
        repository_ids: [Number(repoId)],
        permissions: {
          metadata: 'read',
          contents: 'read',
          pull_requests: 'read',
        },
      }),
      allow: [403, 404, 422],
    },
  );
  // The app was removed or paused there, or this repo was taken off its list.
  if (!response.ok) throw new AddonError('auth', GITHUB_ENDED);
  const { token } = (await jsonOf<{ token: string }>(response))!;
  return { token, connected: true };
}
