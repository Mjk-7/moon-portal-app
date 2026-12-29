import { getMongoDb } from '@/lib/db/mongoose';
import { db } from '@/lib/mongodb/db-client';
import { fail, nowIso, requireProjectPermission } from '@/lib/workspace/server';
import type { AddonReading, ProjectAddon } from '@/models/addons';
import { type Project, PROJECT_STATUS } from '@/models/workspace';

import { readGitHub, repoOf } from './github';
import { GITHUB_ENDED } from './githubApi';
import { githubAppReady } from './githubApp';
import { googleSignInReady } from './google';
import { keepFrom } from './history';
import { instagramSignInReady, readInstagram } from './instagram';
import { instagramLookupReady, publicAccountOf } from './instagramPublic';
import { type AddonTarget, readAddonLink } from './links';
import { decryptSecret, encryptSecret, secretsReady } from './secrets';
import {
  AddonError,
  type Identity,
  problemOf,
  type ServiceReading,
} from './service';
import {
  type AddonProblem,
  type AddonType,
  type AddonView,
  isAddonType,
} from './types';
import { channelOf, readYouTube, youtubeKey } from './youtube';

/*
 * Addons on a project's KPI tab. Server only.
 *
 * Collections:
 *   ProjectAddon  one per box, with the numbers it last read
 *   AddonReading  its running totals over the last 30 days (./history)
 *
 * Everyone who can open the project sees the boxes; only its leads add,
 * connect and remove them. Numbers are read again when someone opens the tab
 * and they are over an hour old, and once a day by /api/cron/project-addons
 * so there is always a reading from two days and four weeks ago.
 */

const MINUTE = 60_000;
/** Numbers younger than this are not asked for again. */
const FRESH_MS = 60 * MINUTE;
/** After a try, wait this long before the next one, whoever asks. */
const RETRY_MS = 10 * MINUTE;

/** Boxes one project can have, so a page never asks for too much at once. */
const MAX_PER_PROJECT = 20;

/* --------------------------------- access --------------------------------- */

/**
 * Loads the project for one of its leads. Anyone else who can open it gets
 * a 403, and people who can't see it a 404.
 */
export async function requireProjectLead(projectId: string) {
  const guard = await requireProjectPermission(projectId, 'projects:read');
  if (guard.response || !guard.project || !guard.user) return guard;
  const { leadIds } = guard.project as Project;
  if (!(leadIds ?? []).includes(guard.user.id))
    return {
      ...guard,
      response: fail(403, 'Only the project’s leads can change its addons.'),
    };
  return guard;
}

/* --------------------------------- indexes -------------------------------- */

let indexed: Promise<unknown> | null = null;

/** Made once per server, before the first write. */
const ensureIndexes = () =>
  (indexed ??= getMongoDb()
    .then((mongo) =>
      Promise.all([
        mongo
          .collection('ProjectAddon')
          .createIndex({ projectId: 1, type: 1, ref: 1 }, { unique: true }),
        mongo.collection('AddonReading').createIndex({ addonId: 1, at: -1 }),
      ]),
    )
    .catch((e) => {
      indexed = null;
      console.error('[addons] indexes', e);
    }));

const isDuplicate = (error: unknown) =>
  (error as { code?: number })?.code === 11000;

/* ----------------------------------- view --------------------------------- */

const SIGN_IN_READY: Record<AddonType, () => boolean> = {
  YOUTUBE: googleSignInReady,
  GITHUB: githubAppReady,
  INSTAGRAM: instagramSignInReady,
};

/** Whether connecting this kind can be offered at all. */
export const signInReady = (type: AddonType) =>
  secretsReady() && SIGN_IN_READY[type]();

/** A repo everyone can see, as far as we know: nobody has to connect it. */
const isPublicRepo = (addon: ProjectAddon) =>
  addon.type === 'GITHUB' &&
  addon.connection === 'NONE' &&
  addon.problem?.code !== 'not-found';

/** Whether any numbers can be read with what the portal has now. */
const isReadable = (addon: ProjectAddon) =>
  addon.connection === 'ON' ||
  isPublicRepo(addon) ||
  (addon.type === 'YOUTUBE' && !!youtubeKey()) ||
  (addon.type === 'INSTAGRAM' && instagramLookupReady());

/**
 * An Instagram account while signing in is not set up on the portal: what is
 * public is all there is to show, so the box asks for nothing more.
 */
const isPublicOnly = (addon: ProjectAddon) =>
  addon.type === 'INSTAGRAM' && isReadable(addon) && !signInReady(addon.type);

const since = (time: string | null | undefined) =>
  time ? Date.now() - Date.parse(time) : Infinity;

const isDue = (addon: ProjectAddon) =>
  isReadable(addon) &&
  since(addon.statsAt) >= FRESH_MS &&
  since(addon.triedAt) >= RETRY_MS;

/** What the browser gets; the token stays here. */
export function addonView(addon: ProjectAddon): AddonView {
  const { type, connection } = addon;
  return {
    id: addon.id,
    type,
    title: addon.label || addon.title || addon.handle,
    handle: addon.handle,
    url: addon.url,
    image: addon.image ?? null,
    connection,
    needs:
      connection === 'ON' || isPublicRepo(addon) || isPublicOnly(addon)
        ? null
        : !signInReady(type)
          ? 'KEY'
          : connection === 'EXPIRED'
            ? 'RECONNECT'
            : 'CONNECT',
    readable: isReadable(addon),
    stats: addon.stats ?? null,
    statsAt: addon.statsAt ?? null,
    problem: addon.problem ?? null,
    due: isDue(addon),
  };
}

/* -------------------------------- list, add ------------------------------- */

export const projectAddons = (projectId: string): Promise<ProjectAddon[]> =>
  db.projectAddon.findMany({
    where: { projectId },
    orderBy: { createdAt: 'asc' },
  });

export const findAddon = (
  projectId: string,
  id: string,
): Promise<ProjectAddon | null> =>
  db.projectAddon.findFirst({ where: { id, projectId } });

/** A mistake in what a lead typed, with the status to answer. */
export class AddonInputError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

const asText = (value: unknown, max: number) =>
  typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null;

/**
 * Looks the link up, so a typo is caught while the form is still open.
 * Nothing is found when it can't be looked up now: YouTube or Instagram
 * without its key, or the service being busy. A repo GitHub does not show may
 * be a private one, so it comes back as a problem that connecting it solves.
 */
async function lookUp(
  type: AddonType,
  target: AddonTarget,
): Promise<{ found?: Identity; problem?: AddonProblem }> {
  try {
    if (type === 'GITHUB') return { found: await repoOf(target) };
    const key = youtubeKey();
    if (type === 'YOUTUBE' && key)
      return { found: await channelOf(target, { key }) };
    if (type === 'INSTAGRAM' && instagramLookupReady())
      return { found: await publicAccountOf(target.handle) };
  } catch (error) {
    if (error instanceof AddonError && error.code === 'not-found') {
      if (type === 'GITHUB' && signInReady(type))
        return { problem: problemOf(error) };
      throw new AddonInputError(
        type === 'GITHUB'
          ? `${error.message} Private repos can be added once an admin sets up GitHub on the portal.`
          : error.message,
      );
    }
  }
  return {};
}

/** Adds a box: `{ type, link, label? }`. */
export async function addAddon(
  project: Project,
  body: Record<string, unknown>,
  userId: string,
): Promise<ProjectAddon> {
  const { type } = body;
  if (!isAddonType(type)) throw new AddonInputError('Pick what to add.');
  const { target, error } = readAddonLink(type, body.link);
  if (!target) throw new AddonInputError(error);

  const existing = await projectAddons(project.id);
  if (existing.length >= MAX_PER_PROJECT)
    throw new AddonInputError(
      `A project can have ${MAX_PER_PROJECT} addons. Remove one first.`,
    );
  const already = () =>
    new AddonInputError(`${target.handle} is on this project already.`, 409);
  if (existing.some((a) => a.type === type && a.ref === target.ref))
    throw already();

  const { found, problem } = await lookUp(type, target);
  // The same channel or repo behind another link.
  if (
    found &&
    existing.some((a) => a.type === type && a.externalId === found.externalId)
  )
    throw already();

  await ensureIndexes();
  const now = nowIso();
  try {
    return await db.projectAddon.create({
      data: {
        companyId: project.companyId,
        projectId: project.id,
        type,
        ref: target.ref,
        label: asText(body.label, 60),
        ...identityData(found ?? target),
        connection: 'NONE',
        secret: null,
        stats: null,
        statsAt: null,
        triedAt: null,
        problem: problem ?? null,
        createdById: userId,
        createdAt: now,
        updatedAt: now,
      },
    });
  } catch (e) {
    if (isDuplicate(e)) throw already();
    throw e;
  }
}

/* --------------------------------- reading -------------------------------- */

/** Only an identity's own fields, whatever else came with it. */
export const identityData = (
  found: AddonTarget | Identity,
): Pick<ProjectAddon, 'externalId' | 'title' | 'handle' | 'url' | 'image'> => ({
  externalId: 'externalId' in found ? found.externalId : null,
  title: 'title' in found ? found.title : null,
  handle: found.handle,
  url: found.url,
  image: 'image' in found ? found.image : null,
});

async function read(addon: ProjectAddon): Promise<ServiceReading> {
  const secret = decryptSecret(addon.id, addon.secret);
  // Set, but it can't be opened: ADDONS_SECRET_KEY was changed or removed.
  const lost = !!addon.secret && !secret;
  switch (addon.type) {
    case 'GITHUB':
      if (lost) throw new AddonError('auth', GITHUB_ENDED);
      return readGitHub(addon, secret);
    case 'INSTAGRAM': {
      if (!secret && !instagramLookupReady())
        throw new AddonError('auth', 'The Instagram sign-in ended.');
      const reading = await readInstagram(addon, secret);
      return lost ? { ...reading, signedOut: true } : reading;
    }
    case 'YOUTUBE': {
      if (lost && !youtubeKey())
        throw new AddonError('auth', 'The Google sign-in ended.');
      const reading = await readYouTube(addon, secret);
      return lost ? { ...reading, signedOut: true } : reading;
    }
  }
}

/** What is stored when a sign-in ended. */
const SIGNED_OUT = { connection: 'EXPIRED', secret: null } as const;

/**
 * Reads the box's numbers again and stores them. One try at a time: when
 * another request is already on it, what is stored now comes back. Null when
 * the box was removed meanwhile.
 */
export async function refreshAddon(
  addon: ProjectAddon,
): Promise<ProjectAddon | null> {
  const now = nowIso();
  const current = () => db.projectAddon.findFirst({ where: { id: addon.id } });
  const save = async (data: Partial<ProjectAddon>) => {
    await db.projectAddon.updateMany({
      // Not when it was connected or removed while this was reading.
      where: { id: addon.id, triedAt: now },
      data: { ...data, updatedAt: nowIso() },
    });
    return current();
  };

  const mine = await db.projectAddon.updateMany({
    where: { id: addon.id, triedAt: addon.triedAt ?? null },
    data: { triedAt: now },
  });
  if (!mine.count) return current();

  try {
    const reading = await read(addon);
    await ensureIndexes();
    await db.addonReading.create({
      data: { addonId: addon.id, at: now, values: reading.totals },
    });
    const kept: AddonReading[] = await db.addonReading.findMany({
      where: { addonId: addon.id, at: { gte: keepFrom() } },
    });
    return await save({
      ...identityData(reading.identity),
      stats: reading.stats(kept),
      statsAt: now,
      problem: reading.problem ?? null,
      ...(reading.secret && {
        secret: encryptSecret(addon.id, reading.secret),
      }),
      ...(reading.signedOut && SIGNED_OUT),
    });
  } catch (error) {
    if (!(error instanceof AddonError))
      console.error('[addons] refresh', addon.type, addon.id, error);
    const problem = problemOf(error);
    // The access was taken back, so what it gave us goes too.
    const ended = problem.code === 'auth';
    return save({
      problem,
      ...(ended && { ...SIGNED_OUT, stats: null, statsAt: null }),
    });
  }
}

/** Reads a box again if its numbers are old enough. */
export const refreshIfDue = (addon: ProjectAddon) =>
  isDue(addon) ? refreshAddon(addon) : Promise.resolve(addon);

/* -------------------------------- daily job ------------------------------- */

const AT_ONCE = 4;

/**
 * Reads every box once, so each has a reading per day to compare with, and
 * clears what is over 30 days old. Stops starting new ones after `budgetMs`;
 * the ones that waited longest go first, so none is left behind for good.
 */
export async function refreshAllAddons({ budgetMs = 240_000 } = {}) {
  const started = Date.now();
  await ensureIndexes();
  const old = keepFrom();
  const cleared = await db.addonReading.deleteMany({
    where: { at: { lt: old } },
  });
  await db.projectAddon.updateMany({
    where: { statsAt: { lt: old } },
    data: { stats: null, statsAt: null },
  });

  const addons: ProjectAddon[] = await db.projectAddon.findMany({
    orderBy: { triedAt: 'asc' },
  });
  // Not those of a project that was archived.
  const projects: Pick<Project, 'id' | 'status'>[] = await db.project.findMany({
    where: { id: { in: Array.from(new Set(addons.map((a) => a.projectId))) } },
    select: { id: true, status: true },
  });
  const running = new Set(
    projects
      .filter((p) => p.status !== PROJECT_STATUS.ARCHIVED)
      .map((p) => p.id),
  );
  const queue = addons.filter((a) => isReadable(a) && running.has(a.projectId));

  const result = { boxes: queue.length, read: 0, failed: 0, left: 0 };
  const worker = async () => {
    for (let addon = queue.shift(); addon; addon = queue.shift()) {
      if (Date.now() - started > budgetMs) {
        result.left += 1;
        continue;
      }
      const after = await refreshAddon(addon).catch((e) => {
        console.error('[addons] daily', addon!.id, e);
        return null;
      });
      if (after && !after.problem) result.read += 1;
      else result.failed += 1;
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  return { ...result, readingsCleared: cleared.count };
}
