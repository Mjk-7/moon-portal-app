import { AddonError, call, jsonOf } from './service';

/*
 * The channel owner's Google sign-in (OAuth 2.0), for the numbers only they
 * may see. Server only. It is separate from signing in to the portal: it
 * asks to read YouTube numbers and nothing else, and can't change anything.
 *
 *   YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET  a "Web application" client of
 *   the portal's Google project, with <portal>/api/addons/callback/google as
 *   an authorised redirect address.
 */

const SCOPES = [
  'https://www.googleapis.com/auth/yt-analytics.readonly',
  'https://www.googleapis.com/auth/youtube.readonly',
];

const client = () => {
  const id = process.env.YOUTUBE_CLIENT_ID?.trim();
  const secret = process.env.YOUTUBE_CLIENT_SECRET?.trim();
  return id && secret ? { id, secret } : null;
};

export const googleSignInReady = () => !!client();

const clientOrThrow = () => {
  const found = client();
  if (!found)
    throw new AddonError(
      'setup',
      'Google sign-in is not set up on the portal yet.',
    );
  return found;
};

/** Google's page where the owner allows the portal to read the numbers. */
export function googleSignInUrl(redirectUri: string, state: string): string {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: clientOrThrow().id,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPES.join(' '),
    state,
    // A lasting sign-in, so the daily job can read the numbers too. Google
    // only gives one when the consent page is shown.
    access_type: 'offline',
    prompt: 'consent select_account',
  }).toString();
  return url.toString();
}

type TokenAnswer = {
  access_token?: string;
  refresh_token?: string;
  scope?: string;
  error?: string;
};

async function askForToken(
  params: Record<string, string>,
): Promise<TokenAnswer> {
  const { id, secret } = clientOrThrow();
  const response = await call('Google', 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: id,
      client_secret: secret,
      ...params,
    }),
  });
  const answer = (await jsonOf<TokenAnswer>(response)) ?? {};
  if (response.ok && answer.access_token) return answer;
  console.error('[addons] google token', response.status, answer.error);
  // The owner took the access back, it was not used for six months, or the
  // portal's client changed: only signing in again helps.
  if (
    answer.error === 'invalid_grant' ||
    answer.error === 'unauthorized_client'
  )
    throw new AddonError('auth', 'The Google sign-in for this channel ended.');
  if (answer.error === 'invalid_client')
    throw new AddonError(
      'setup',
      'Google did not accept the portal’s sign-in keys. An admin needs to check them.',
    );
  throw new AddonError('down', 'Google could not check the sign-in just now.');
}

/** Swaps the code Google sent back for a lasting sign-in. */
export async function finishGoogleSignIn(code: string, redirectUri: string) {
  const answer = await askForToken({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
  });
  const given = (answer.scope ?? '').split(' ');
  return {
    accessToken: answer.access_token!,
    refreshToken: answer.refresh_token ?? null,
    /** People can untick what is asked for on Google's page. */
    allowedAll: SCOPES.every((scope) => given.includes(scope)),
  };
}

/** A fresh hour-long access token from the stored sign-in. */
export const googleAccessToken = async (refreshToken: string) =>
  (
    await askForToken({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    })
  ).access_token!;
