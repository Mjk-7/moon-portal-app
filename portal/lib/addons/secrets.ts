import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from 'crypto';

/*
 * Keeps the sign-ins and access tokens of addons safe. Server only.
 *
 * Tokens are stored encrypted (AES-256-GCM, a fresh random IV each time) and
 * tied to the addon they belong to, so a copy of the database is no use
 * without ADDONS_SECRET_KEY and one addon's token can't be pasted into
 * another. The same key, through its own derived key, signs the `state` that
 * travels to Google, GitHub or Instagram and back.
 *
 *   ADDONS_SECRET_KEY  at least 32 characters, e.g. `openssl rand -base64 32`.
 *                      Changing it means everyone connects again.
 */

const VERSION = 'v1';
const MIN_KEY_LENGTH = 32;

const masterKey = () => {
  const key = process.env.ADDONS_SECRET_KEY?.trim() ?? '';
  return key.length >= MIN_KEY_LENGTH ? key : null;
};

/** Whether tokens can be stored; without the key, nothing can be connected. */
export const secretsReady = () => !!masterKey();

function keyFor(use: 'store' | 'state'): Buffer {
  const key = masterKey();
  if (!key) throw new Error('ADDONS_SECRET_KEY is missing or too short.');
  return Buffer.from(hkdfSync('sha256', key, 'portal-addons', use, 32));
}

/** What is kept for an addon that is connected. */
export type AddonSecret = {
  /** The sign-in; for GitHub, the number of the app's installation. */
  token: string;
  /** When the token was given, for the kinds that need renewing. */
  since?: string;
};

export function encryptSecret(addonId: string, secret: AddonSecret): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFor('store'), iv);
  cipher.setAAD(Buffer.from(addonId));
  const data = Buffer.concat([
    cipher.update(JSON.stringify(secret), 'utf8'),
    cipher.final(),
  ]);
  return [VERSION, iv, cipher.getAuthTag(), data]
    .map((part) =>
      typeof part === 'string' ? part : part.toString('base64url'),
    )
    .join('.');
}

/** The stored token, or null when the key changed or it was tampered with. */
export function decryptSecret(
  addonId: string,
  stored: string | null | undefined,
): AddonSecret | null {
  const [version, iv, tag, data] = (stored ?? '').split('.');
  if (version !== VERSION || !iv || !tag || !data || !secretsReady())
    return null;
  try {
    const decipher = createDecipheriv(
      'aes-256-gcm',
      keyFor('store'),
      Buffer.from(iv, 'base64url'),
      { authTagLength: 16 },
    );
    decipher.setAAD(Buffer.from(addonId));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    const text = Buffer.concat([
      decipher.update(Buffer.from(data, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
    return JSON.parse(text) as AddonSecret;
  } catch {
    return null;
  }
}

/* ---------------------------------- state --------------------------------- */

/** What comes back with someone after they sign in elsewhere. */
export type ConnectState = {
  addonId: string;
  projectId: string;
  userId: string;
  /** Makes each one different. */
  nonce: string;
  /** GitHub's page to pick repos was shown already. */
  picked?: boolean;
  /** Milliseconds since 1970. */
  expires: number;
};

const sign = (body: string) =>
  createHmac('sha256', keyFor('state')).update(body).digest();

export function signState(state: ConnectState): string {
  const body = Buffer.from(JSON.stringify(state)).toString('base64url');
  return `${body}.${sign(body).toString('base64url')}`;
}

/** The state, if this server signed it. Whether it expired is up to you. */
export function readState(value: string | null): ConnectState | null {
  const [body, signature] = (value ?? '').split('.');
  if (!body || !signature || !secretsReady()) return null;
  const expected = sign(body);
  const given = Buffer.from(signature, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected))
    return null;
  try {
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

/**
 * A secret only this server can work out for a state. GitHub gets its hash
 * with the sign-in and the secret itself after, so a code someone else got
 * hold of is no use to them (PKCE).
 */
export const verifierOf = (state: string) =>
  createHmac('sha256', keyFor('state'))
    .update(`verifier:${state}`)
    .digest('base64url');

export const challengeOf = (verifier: string) =>
  createHash('sha256').update(verifier).digest('base64url');
