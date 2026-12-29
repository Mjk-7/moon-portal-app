import type {
  AddonConnection,
  AddonProblem,
  AddonStats,
  AddonType,
} from '../lib/addons/types';
import {
  type BaseModel,
  createCrudSchemas,
  type Loose,
  type Nullable,
} from './shared/base';

/*
 * Addons on a project's KPI tab (see lib/addons). Ids of other collections
 * are kept as plain strings.
 */

/** One box: a YouTube channel, a GitHub repo or an Instagram account. */
export type ProjectAddon = Loose<
  BaseModel & {
    companyId: string;
    projectId: string;
    type: AddonType;
    /**
     * What it points at, the same however the link was typed (see
     * lib/addons/links). A project has each only once.
     */
    ref: string;
    /** The name a lead typed for it. */
    label?: Nullable<string>;
    /** From the link at first, then what the service says. */
    handle: string;
    url: string;
    title?: Nullable<string>;
    image?: Nullable<string>;
    /** The service's own id: the channel's or the account's. */
    externalId?: Nullable<string>;
    connection: AddonConnection;
    connectedAt?: Nullable<string>;
    connectedById?: Nullable<string>;
    /**
     * What connecting it gave, encrypted (lib/addons/secrets). It never
     * leaves the server.
     */
    secret?: Nullable<string>;
    stats?: Nullable<AddonStats>;
    /** When `stats` was read. */
    statsAt?: Nullable<string>;
    /** When it was last tried, worked or not. */
    triedAt?: Nullable<string>;
    /** Why the last try failed (or only partly worked). */
    problem?: Nullable<AddonProblem>;
    createdById: string;
  }
>;

/**
 * A box's running totals at one moment, kept for 30 days to work out how
 * much they grew.
 */
export type AddonReading = Loose<
  BaseModel & {
    addonId: string;
    at: string;
    values: Record<string, number>;
  }
>;

export const projectAddonSchemas = createCrudSchemas<ProjectAddon>();
export const addonReadingSchemas = createCrudSchemas<AddonReading>();
