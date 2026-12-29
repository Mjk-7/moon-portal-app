import { randomBytes } from 'crypto';

import { db } from '@/lib/mongodb/db-client';
import { nowIso } from '@/lib/workspace/server';
import type { ProjectAddon } from '@/models/addons';

import { repoOf } from './github';
import {
  finishGitHubSignIn,
  githubInstallUrl,
  githubSignInUrl,
  installationOf,
} from './githubApp';
import { finishGoogleSignIn, googleSignInUrl } from './google';
import {
  accountOf,
  finishInstagramSignIn,
  instagramSignInUrl,
} from './instagram';
import { type AddonSecret, encryptSecret, signState } from './secrets';
import { identityData } from './server';
import { AddonError, type Identity } from './service';
import { ADDON_TYPES, type AddonType, type ConnectResult } from './types';
import { channelOf, findChannels } from './youtube';

/*
 * Connecting a box: a lead presses Connect, the account's owner signs in at
 * Google, GitHub or Instagram in that browser, and comes back to
 * /api/addons/callback/<provider>. Server only.
 *
 * `state` says which box it is for. It is signed, lasts ten minutes, and
 * only counts in the browser that has the same one in a cookie. What comes
 * back is only kept when the account that signed in is the one in the box,
 * or for GitHub, one that can open the repo in it.
 */

export const CONNECT_MINUTES = 10;

/** The last part of the callback address, by kind. */
const PROVIDERS: Record<AddonType, string> = {
  YOUTUBE: 'google',
  GITHUB: 'github',
  INSTAGRAM: 'instagram',
};

export const typeOfProvider = (provider: string): AddonType | null =>
  ADDON_TYPES.find((type) => PROVIDERS[type] === provider) ?? null;

const redirectUri = (origin: string, type: AddonType) =>
  `${origin}/api/addons/callback/${PROVIDERS[type]}`;

const newState = (addon: ProjectAddon, userId: string, picked = false) =>
  signState({
    addonId: addon.id,
    projectId: addon.projectId,
    userId,
    nonce: randomBytes(24).toString('base64url'),
    ...(picked && { picked }),
    expires: Date.now() + CONNECT_MINUTES * 60_000,
  });

/** A page elsewhere to send the browser to, and the state for its cookie. */
export type NextStep = { url: string; state: string };

const SIGN_IN_URL: Record<AddonType, (back: string, state: string) => string> =
  {
    YOUTUBE: googleSignInUrl,
    GITHUB: githubSignInUrl,
    INSTAGRAM: instagramSignInUrl,
  };

/** Where to send the browser to sign in. */
export function startConnect(
  addon: ProjectAddon,
  userId: string,
  origin: string,
  /** GitHub: they come from picking repos, so don't ask for that again. */
  picked = false,
): NextStep {
  const state = newState(addon, userId, picked);
  return {
    state,
    url: SIGN_IN_URL[addon.type](redirectUri(origin, addon.type), state),
  };
}

type SignIn =
  | { result: Exclude<ConnectResult, 'connected'> }
  /** GitHub: signed in, but the app may not read the repo yet. */
  | { result: 'pick' }
  | { result: 'connected'; identity: Identity; secret: AddonSecret };

async function signInGoogle(
  addon: ProjectAddon,
  code: string,
  back: string,
): Promise<SignIn> {
  const { accessToken, refreshToken, allowedAll } = await finishGoogleSignIn(
    code,
    back,
  );
  if (!allowedAll) return { result: 'missing-access' };
  if (!refreshToken) return { result: 'failed' };
  const auth = { token: accessToken };
  const [channel, own] = await Promise.all([
    channelOf(addon, auth),
    findChannels({ mine: 'true' }, auth),
  ]);
  return own.some((c) => c.externalId === channel.externalId)
    ? {
        result: 'connected',
        identity: channel,
        secret: { token: refreshToken },
      }
    : { result: 'wrong-account' };
}

async function signInInstagram(
  addon: ProjectAddon,
  code: string,
  back: string,
): Promise<SignIn> {
  const { secret, allowedAll } = await finishInstagramSignIn(code, back);
  if (!allowedAll) return { result: 'missing-access' };
  const account = await accountOf(secret.token);
  return account.externalId === addon.externalId ||
    account.handle.toLowerCase() === `@${addon.ref}`
    ? { result: 'connected', identity: account, secret }
    : { result: 'wrong-account' };
}

/**
 * Someone's GitHub sign-in opens a private repo only when both they and the
 * app may, so this proves the portal shows nothing they can't see already.
 */
async function signInGitHub(
  addon: ProjectAddon,
  code: string,
  back: string,
  state: string,
): Promise<SignIn> {
  const auth = await finishGitHubSignIn(code, back, state);
  try {
    const { fullName, stars, openIssuesAndPulls, ...identity } = await repoOf(
      addon,
      auth,
    );
    // Another repo took over the name since this box was last connected.
    if (addon.externalId && addon.externalId !== identity.externalId)
      return { result: 'no-repo' };
    const installation = await installationOf(fullName);
    if (!installation) return { result: 'pick' };
    return { result: 'connected', identity, secret: { token: installation } };
  } catch (error) {
    if (error instanceof AddonError && error.code === 'not-found')
      return { result: 'pick' };
    throw error;
  }
}

const SIGN_IN: Record<
  AddonType,
  (
    addon: ProjectAddon,
    code: string,
    back: string,
    state: string,
  ) => Promise<SignIn>
> = {
  YOUTUBE: signInGoogle,
  GITHUB: signInGitHub,
  INSTAGRAM: signInInstagram,
};

/**
 * Finishes a sign-in with the code that came back. Says how it went, or
 * where to go next.
 */
export async function finishConnect(
  addon: ProjectAddon,
  { code, state, picked }: { code: string; state: string; picked: boolean },
  userId: string,
  origin: string,
): Promise<ConnectResult | NextStep> {
  try {
    const back = redirectUri(origin, addon.type);
    const signIn = await SIGN_IN[addon.type](addon, code, back, state);
    if (signIn.result === 'pick') {
      if (picked) return 'no-repo';
      const next = newState(addon, userId, true);
      return { state: next, url: await githubInstallUrl(next) };
    }
    if (signIn.result !== 'connected') return signIn.result;
    const now = nowIso();
    await db.projectAddon.update({
      where: { id: addon.id },
      data: {
        ...identityData(signIn.identity),
        connection: 'ON',
        connectedAt: now,
        connectedById: userId,
        secret: encryptSecret(addon.id, signIn.secret),
        problem: null,
        // Due straight away, so the page reads the new numbers when it opens.
        statsAt: null,
        triedAt: null,
        updatedAt: now,
      },
    });
    return 'connected';
  } catch (error) {
    if (!(error instanceof AddonError))
      console.error('[addons] connect', addon.type, addon.id, error);
    // The link in the box leads nowhere, so no account can match it.
    return error instanceof AddonError && error.code === 'not-found'
      ? 'wrong-account'
      : 'failed';
  }
}
