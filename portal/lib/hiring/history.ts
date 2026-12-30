import { nowIso } from '@/lib/workspace/server';
import type {
  ApplicationEvent,
  ApplicationTag,
  JobOpening,
  OpeningEvent,
} from '@/models/hiring';

import { tagMeta } from './pool';
import { parseOpeningInput } from './server';

/*
 * Who did what, for the history on candidates and job openings.
 */

/** Who a change belongs to: a person, or Claude deciding while it works for them. */
export interface Actor {
  userId: string;
  byClaude?: boolean;
}

/** The parts of an event that say whose it is. */
export const actorFields = ({ userId, byClaude }: Actor) => ({
  byUserId: userId,
  ...(byClaude && { byClaude: true }),
});

/* -------------------------------- openings ------------------------------- */

const PART_LABELS: Partial<Record<keyof JobOpening, string>> = {
  title: 'title',
  department: 'department',
  location: 'location',
  employmentType: 'employment type',
  description: 'summary',
  details: 'details',
  applyPage: 'apply page design',
  showcaseVideo: 'showcase video',
  notes: 'team notes',
  screening: 'screening requirements',
  fields: 'application form',
  task: 'take-home task',
  replyToLead: 'reply setting',
  followUps: 'task follow-ups',
};

const joined = (parts: string[]) =>
  parts.length > 1
    ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
    : (parts[0] ?? '');

/** The same value however its keys are ordered or its blanks are written. */
const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, v]) => v !== null && v !== undefined)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, canonical(v)]),
    );
  return value ?? null;
};

const same = (a: unknown, b: unknown) =>
  JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

/**
 * What saving `data` changes about `opening`, one event per kind of change.
 * The editor sends every field on each save, so only real differences count.
 */
export function openingEvents(
  opening: JobOpening,
  data: Partial<JobOpening>,
  actor: Actor,
): OpeningEvent[] {
  // Read the stored values the way the new ones were, so older openings
  // saved in another shape don't look edited.
  const before = parseOpeningInput({
    replyToLead: true,
    ...Object.fromEntries(
      Object.entries(opening).filter(([, v]) => v !== null && v !== undefined),
    ),
  }).data;
  const base = { at: nowIso(), ...actorFields(actor) };
  const events: OpeningEvent[] = [];

  if (data.status && data.status !== opening.status)
    events.push({
      ...base,
      type: 'STATUS',
      from: opening.status,
      to: data.status,
    });
  if (
    'hiringLeadId' in data &&
    (data.hiringLeadId ?? null) !== (opening.hiringLeadId ?? null)
  )
    events.push({
      ...base,
      type: 'LEAD',
      from: opening.hiringLeadId ?? null,
      to: data.hiringLeadId ?? null,
    });
  const parts = (Object.keys(PART_LABELS) as Array<keyof JobOpening>)
    .filter((key) => key in data && !same(before[key], data[key]))
    .map((key) => PART_LABELS[key] as string);
  if (parts.length)
    events.push({ ...base, type: 'EDITED', text: joined(parts) });
  return events;
}

/** The update that adds `events`, or nothing when there are none. */
export const pushEvents = (events: OpeningEvent[]) =>
  events.length ? { history: { push: { $each: events } } } : {};

/* ------------------------------- candidates ------------------------------ */

/** The event for new notes on a candidate, or null when they are the same. */
export function notesEvent(
  before: string | null | undefined,
  after: string,
  actor: Actor,
): ApplicationEvent | null {
  if ((before ?? '') === after) return null;
  return {
    type: 'NOTE',
    at: nowIso(),
    ...actorFields(actor),
    text: !after
      ? 'Cleared the notes'
      : before
        ? 'Edited the notes'
        : 'Added notes',
  };
}

/** The event for a candidate's new tags, or null when they are the same. */
export function tagsEvent(
  before: ApplicationTag[],
  after: ApplicationTag[],
  actor: Actor,
): ApplicationEvent | null {
  const names = (list: ApplicationTag[]) =>
    `${list.length > 1 ? 'tags' : 'tag'} ${joined(list.map((t) => `“${tagMeta(t)?.label ?? t}”`))}`;
  const added = after.filter((t) => !before.includes(t));
  const removed = before.filter((t) => !after.includes(t));
  if (!added.length && !removed.length) return null;
  const said = [
    added.length && `added the ${names(added)}`,
    removed.length && `removed the ${names(removed)}`,
  ].filter((s): s is string => !!s);
  return {
    type: 'TAGS',
    at: nowIso(),
    ...actorFields(actor),
    text: joined(said).replace(/^./, (c) => c.toUpperCase()),
  };
}
