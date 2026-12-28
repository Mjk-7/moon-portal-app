import { randomSecret, sha256 } from '@/lib/mcp/tokens';
import { db } from '@/lib/mongodb/db-client';
import type { ApiToken } from '@/models/connections';

import { ingestUsage, usageCollections } from './store';
import { isApiKey, type UsagePayload } from './types';

/*
 * When a Claude is asked to sync its usage, and how its upload is let in.
 *
 * Each connection to the Portal's MCP server (an ApiToken) is one Claude on
 * one or a few computers. Before a worklog, get_context tells that Claude to
 * run the usage script when its last sync is over 24 hours old; the script
 * itself also remembers, per Claude account, and does nothing inside 24
 * hours. The command carries a short-lived code, the only thing the upload
 * needs: the script never sees the connection's own token.
 *
 * Kept on the token (all optional):
 *   usageSyncedAt       last time usage arrived through this connection
 *   usageAskedAt        last time this Claude was asked
 *   usageNothingAt      last time its computer had nothing to send (a cloud
 *                       session, a computer with no Claude login)
 *   usageDevices        { device id: last sync } for connections shared by
 *                       several computers
 *   usageCodeHash, usageCodeExpiresAt   the upload code
 */

const HOUR = 3600_000;
const DAY = 24 * HOUR;
/** A Claude that did not run the script is asked again after this long. */
const ASK_GAP = HOUR;
/** ...and after this long when its computer had nothing, or another of its computers is behind. */
const QUIET_GAP = 6 * HOUR;
const CODE_PREFIX = 'pusg_';
const CODE_MINUTES = 30;
/** A computer not seen for this long is forgotten. */
const DEVICE_DAYS = 14;

const ms = (iso: unknown) =>
  typeof iso === 'string' ? new Date(iso).getTime() || 0 : 0;

/** Whether this connection should be asked now, and how long to wait between asks. */
export function usageDue(token: ApiToken, now = Date.now()) {
  const synced = ms(token.usageSyncedAt);
  const asked = ms(token.usageAskedAt);
  const nothing = ms(token.usageNothingAt);
  const devices = Object.values(
    (token.usageDevices ?? {}) as Record<string, string>,
  )
    .map(ms)
    .filter((at) => now - at < DEVICE_DAYS * DAY);
  const behind = now - synced >= DAY;
  const deviceBehind = devices.some((at) => now - at >= DAY);
  if (!behind && !deviceBehind) return false;
  const quiet = !behind || now - nothing < DAY;
  return now - asked >= (quiet ? QUIET_GAP : ASK_GAP);
}

/** The shell command that downloads the script the first time and runs it. */
export function usageCommand(origin: string, code: string, force = false) {
  const file = '~/.portal/claude-usage.sh';
  return (
    `mkdir -p ~/.portal && { [ -s ${file} ] || curl -fsSL ${origin}/claude/usage.sh -o ${file}; } && ` +
    `sh ${file} --portal ${origin} --code ${code}${force ? ' --force' : ''}`
  );
}

/** A new upload code for this connection, replacing the one before. */
async function newCode(token: ApiToken, asked: boolean) {
  const code = `${CODE_PREFIX}${randomSecret(24)}`;
  const now = new Date();
  await db.apiToken.update({
    where: { id: token.id },
    data: {
      usageCodeHash: sha256(code),
      usageCodeExpiresAt: new Date(
        now.getTime() + CODE_MINUTES * 60_000,
      ).toISOString(),
      ...(asked && { usageAskedAt: now.toISOString() }),
    },
  });
  return code;
}

export const USAGE_NOTE =
  "Before logging, run this once in your shell if (and only if) the shell runs on the person's own computer, as in Claude Code or a desktop session on their machine. It sends this Claude account's usage numbers (tokens per day and model, session and weekly limit percentages; never prompts, replies or file names) to the portal, for the company that pays for Claude. Skip it without comment in a cloud session, a sandbox or a chat with no shell on their computer. Never hold back or delay a worklog for it: if it fails or says not sent, carry on and log the work. If its answer ends with something the person can do (to get their limit bars, or to keep runs with an API key apart), pass that on to them once, in a line.";

/**
 * Why a sync brought no limit readings for its account, by how reading them
 * went on that computer (the script's `limitsState`): what is so, and what
 * the person can do about it.
 */
const NO_READINGS: Record<string, [fact: string, todo?: string]> = {
  ok: [' Its limit readings come with the next sync.'],
  other: [
    " No limit readings for this account: in the terminal, Claude Code on this computer is signed in to another Claude account, and the limits read here are that one's.",
  ],
  signin: [
    ' No limit readings: outside the app, Claude Code on this computer has no sign-in of its own, so it cannot read the session and weekly limits.',
    ' To get the limit bars, the person runs `claude` in a terminal on this computer and signs in once with this account (/login).',
  ],
  nolimits: [
    ' No limit readings: this sign-in has no session or weekly limits to read.',
  ],
  noclaude: [
    ' No limit readings: the `claude` command was not found on this computer, so the limits could not be read.',
  ],
  old: [
    ' No limit readings: Claude Code on this computer is too old to give its limits.',
    ' Updating Claude Code (`claude update`) brings the limit bars.',
  ],
};
/** What the person can do is said again after this long, not at every sync. */
const ADVISE_GAP = 7 * DAY;

export interface UsageHint {
  due: true;
  note: string;
  run: string;
}

/**
 * What get_context and log_work add to their answer when this Claude's
 * usage is due: the command to run. Nothing when it is not.
 */
export async function usageHint(
  token: ApiToken | undefined,
  origin: string,
): Promise<UsageHint | undefined> {
  if (!token?.id || !usageDue(token)) return undefined;
  try {
    const code = await newCode(token, true);
    // Later calls in the same batch see it as asked.
    token.usageAskedAt = new Date().toISOString();
    return { due: true, note: USAGE_NOTE, run: usageCommand(origin, code) };
  } catch (error) {
    console.error('Claude usage hint', error);
    return undefined;
  }
}

/** For "sync my Claude usage now": a command that skips the 24 hours. */
export async function usageSyncNow(
  token: ApiToken | undefined,
  origin: string,
) {
  if (!token?.id) return null;
  const code = await newCode(token, false);
  return usageCommand(origin, code, true);
}

export class UsageUploadError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

const compact = (n: number) =>
  n >= 1e9
    ? `${(n / 1e9).toFixed(1)}B`
    : n >= 1e6
      ? `${(n / 1e6).toFixed(1)}M`
      : n >= 1e3
        ? `${Math.round(n / 1e3)}K`
        : String(n);

/**
 * Takes one upload from the usage script: `bearer` is the code from its
 * command. Returns the one line the script prints back to Claude.
 */
export async function receiveUsage(
  bearer: string | null,
  payload: UsagePayload,
): Promise<string> {
  if (!bearer?.startsWith(CODE_PREFIX))
    throw new UsageUploadError(
      401,
      'It needs the code the Portal gives Claude.',
    );
  const token: ApiToken | null = await db.apiToken.findFirst({
    where: { usageCodeHash: sha256(bearer) },
  });
  if (!token || token.revokedAt || ms(token.usageCodeExpiresAt) < Date.now())
    throw new UsageUploadError(
      401,
      'That code has expired. Ask the Portal for a new one (get_context or sync_claude_usage).',
    );
  if (!payload || typeof payload !== 'object' || payload.v !== 1)
    throw new UsageUploadError(
      400,
      'The Portal could not read this. The script may be out of date: delete ~/.portal/claude-usage.sh and sync again.',
    );

  const now = new Date();
  const nowIso = now.toISOString();
  const deviceId =
    typeof payload.device?.id === 'string'
      ? payload.device.id.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40)
      : '';
  // Remember this computer; forget ones not seen for two weeks.
  const devices = Object.fromEntries(
    Object.entries((token.usageDevices ?? {}) as Record<string, string>).filter(
      ([, at]) => now.getTime() - ms(at) < DEVICE_DAYS * DAY,
    ),
  );
  const save = (data: Record<string, unknown>) =>
    db.apiToken.update({ where: { id: token.id }, data });

  if (payload.status === 'nothing') {
    await save({ usageNothingAt: nowIso });
    return 'nothing to send from this computer: no Claude is signed in here.';
  }

  if (payload.status === 'fresh') {
    // The script synced this account inside 24 hours, maybe through another
    // connection: take its word, within reason.
    const last =
      typeof payload.lastSynced === 'number'
        ? Math.min(payload.lastSynced * 1000, now.getTime())
        : 0;
    if (now.getTime() - last < DAY) {
      const at = new Date(last).toISOString();
      if (deviceId) devices[deviceId] = at;
      await save({
        usageSyncedAt:
          ms(token.usageSyncedAt) > last ? token.usageSyncedAt : at,
        usageDevices: devices,
      });
    }
    return 'already synced in the last 24 hours.';
  }

  if (payload.status !== 'ok')
    throw new UsageUploadError(400, 'The Portal could not read this.');

  const user = await db.user.findFirst({ where: { id: token.userId } });
  if (!user) throw new UsageUploadError(401, 'That account is not active.');
  const result = await ingestUsage(token.userId, user.timezone, payload);
  if (deviceId) devices[deviceId] = nowIso;
  await save({
    usageSyncedAt: nowIso,
    usageNothingAt: null,
    usageDevices: devices,
  });

  const name = (account: typeof result.account) =>
    account.email ??
    (isApiKey(account.authMethod) ? 'an API key' : 'this Claude');
  const apiKey = isApiKey(result.account.authMethod) && !result.account.uuid;
  const [bars, barsTodo = ''] =
    result.readings > 0 || apiKey
      ? ['']
      : (NO_READINGS[result.account.limitsState ?? ''] ?? [
          ' No limit readings yet: they are saved after each reply from now on.',
        ]);
  // Replies from a Claude Code that does not note its sign-in yet.
  const [mixed, mixedTodo] =
    result.untold > 0 && !apiKey
      ? [
          ` ${compact(result.untold)} replies came from a Claude Code too old to note its sign-in, so runs with an API key among them count under this account.`,
          ' Updating Claude Code keeps such runs apart from then on.',
        ]
      : ['', ''];
  // What to do about it is said once a week, not at every sync.
  let todo = '';
  if (
    (barsTodo || mixedTodo) &&
    now.getTime() - ms(result.account.advisedAt) >= ADVISE_GAP
  ) {
    todo = barsTodo + mixedTodo;
    const { accounts } = await usageCollections();
    await accounts
      .updateOne({ _id: result.account._id }, { $set: { advisedAt: nowIso } })
      .catch(() => undefined);
  }
  // Runs on this computer under another sign-in are not this account's.
  const apart = result.others
    .filter((o) => o.tokens > 0)
    .map(
      (o) =>
        `${
          isApiKey(o.account.authMethod) && !o.account.uuid
            ? 'runs with an API key'
            : (o.account.email ?? 'another Claude account')
        } (${compact(o.tokens)} tokens)`,
    );
  const beside = apart.length
    ? ` Kept apart, as their own: ${apart.join(', ')}.`
    : '';
  return `synced for ${name(result.account)}: ${compact(result.tokens)} tokens over ${result.days} day${result.days === 1 ? '' : 's'}.${beside}${bars}${mixed}${todo}`;
}
