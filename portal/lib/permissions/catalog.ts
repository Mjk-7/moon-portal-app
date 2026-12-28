/**
 * Catalog of access-control resources and the actions each supports.
 *
 * A permission (a.k.a. "policy" / "rule") is a `resource:action` string such as
 * `worklogs:read` or `users:edit`. Wildcards are supported when matching:
 *   - `*`            → every permission (super-admin)
 *   - `projects:*`   → every action on the projects resource
 *
 * This module is intentionally free of any server-only imports so it can be
 * shared by API route handlers, the admin UI, and the client error boundary.
 */

export const PERMISSION_ACTIONS = [
  'read',
  'create',
  'append',
  'edit',
  'delete',
  'execute',
  'grant',
  'revoke',
  'approve',
] as const;

export type PermissionAction = (typeof PERMISSION_ACTIONS)[number];

export interface ResourceDefinition {
  /** Stable key used as the `resource` half of a permission string. */
  key: string;
  /** Human-friendly label for the admin UI. */
  label: string;
  /** Short description of what the resource covers. */
  description: string;
  /** Actions that make sense for this resource. */
  actions: PermissionAction[];
  /**
   * `company` resources can also be granted through a company role, which
   * applies them inside that company only. A grant on the user record applies
   * to every company.
   */
  scope?: 'global' | 'company';
}

export const PERMISSION_RESOURCES: ResourceDefinition[] = [
  {
    key: 'companies',
    label: 'Companies',
    description:
      'Company profiles. `read` on the user record lists every company; `edit` inside a company role edits that company. Creating companies is reserved for the super admin and cannot be granted.',
    actions: ['read', 'edit'],
    scope: 'company',
  },
  {
    key: 'members',
    label: 'Company members',
    description: 'Who belongs to a company and which roles they hold.',
    actions: ['read', 'create', 'edit', 'delete'],
    scope: 'company',
  },
  {
    key: 'roles',
    label: 'Company roles',
    description: 'The roles a company defines and the permissions in each.',
    actions: ['read', 'create', 'edit', 'delete'],
    scope: 'company',
  },
  {
    key: 'projects',
    label: 'Projects',
    description:
      'Projects inside a company. Without `approve`, a new top-level project is sent as a request; `approve` creates projects straight away and approves or declines requests. Leads of a project add sub-projects under it without asking.',
    actions: ['read', 'create', 'edit', 'delete', 'approve'],
    scope: 'company',
  },
  {
    key: 'tasks',
    label: 'Tasks',
    description: 'Major and minor tasks inside a project.',
    actions: ['read', 'create', 'edit', 'delete'],
    scope: 'company',
  },
  {
    key: 'hiring',
    label: 'Hiring',
    description:
      'Job openings, their application forms and the candidates who applied. Only people with `hiring:read` see the hiring tab; `edit` also lets them email candidates.',
    actions: ['read', 'create', 'edit', 'delete'],
    scope: 'company',
  },
  {
    key: 'agreements',
    label: 'Agreements',
    description:
      "Agreements the company sends out to be signed (NDAs, contractor and client agreements, policies), the document vault of everything signed, and their templates. `read` sees them, their audit trail and every person's file; `create` sends new ones; `edit` reminds, withdraws, edits templates and sets who signs for the company.",
    actions: ['read', 'create', 'edit', 'delete'],
    scope: 'company',
  },
  {
    key: 'confidential',
    label: 'Confidential documents',
    description:
      "Signed documents marked confidential, such as offer letters, pay letters and work agreements. `read` sees them in the vault and in people's files. Meant for HR and owners; people always see their own.",
    actions: ['read'],
    scope: 'company',
  },
  {
    key: 'payments',
    label: 'Payments',
    description:
      "Everyone's pay in the company: who is paid and how much, pay dates, changes to a payment, and marking payments paid. `read` sees them in Admin > Payments; `edit` sets up pay and records payments. Owners have it; give it to HR only if they should see pay.",
    actions: ['read', 'edit'],
    scope: 'company',
  },
  {
    key: 'usage',
    label: 'Claude usage',
    description:
      "How much each person uses the Claude the company pays for: their session and weekly limit bars, tokens per day and model, and what that use would cost on the API. `read` sees it on a person's page and in Admin > Claude usage. Never prompts or replies, only numbers. Owners have it; give it to a manager or HR if they should see it.",
    actions: ['read'],
    scope: 'company',
  },
  {
    key: 'courses',
    label: 'Courses',
    description:
      'Courses a company writes for its people, such as Getting Started and AI 101. A course can go out by email on a day of someone’s trial or of being hired, or be sent to anyone. Every member can take them; `edit` writes them, sets when they are sent and sends them.',
    actions: ['read', 'create', 'edit', 'delete'],
    scope: 'company',
  },
  {
    key: 'users',
    label: 'Users',
    description: 'People who can sign in to the Portal.',
    actions: ['read', 'create', 'edit', 'delete'],
  },
  {
    key: 'permissions',
    label: 'Access policies',
    description:
      'Portal roles and the extra permissions given to individual users.',
    actions: ['read', 'grant', 'revoke'],
  },
  {
    key: 'badges',
    label: 'Badges',
    description:
      'Badge definitions. Badges are awarded automatically from points, worklogs and tasks.',
    actions: ['read', 'create', 'edit', 'delete'],
  },
  {
    key: 'worklogs',
    label: 'Worklogs',
    description: 'Daily worklogs, private notes and later-todos.',
    actions: ['read', 'edit'],
  },
  {
    key: 'notifications',
    label: 'Notifications',
    description: 'In-app notifications and push subscriptions.',
    actions: ['read', 'create', 'edit'],
  },
  {
    key: 'files',
    label: 'Files',
    description: 'File uploads and blob links.',
    actions: ['read', 'create'],
  },
];

/** Resources that a company role can grant. */
export const COMPANY_PERMISSION_RESOURCES = PERMISSION_RESOURCES.filter(
  (r) => r.scope === 'company',
);

/** Every concrete permission a company role can hold. */
export const ALL_COMPANY_PERMISSIONS: string[] =
  COMPANY_PERMISSION_RESOURCES.flatMap((r) =>
    r.actions.map((a) => `${r.key}:${a}`),
  );

/** Every concrete (non-wildcard) permission string the app knows about. */
export const ALL_PERMISSIONS: string[] = PERMISSION_RESOURCES.flatMap((r) =>
  r.actions.map((a) => `${r.key}:${a}`),
);

/** The super-admin wildcard that grants everything. */
export const WILDCARD_PERMISSION = '*';

/** Build a `resource:action` permission string in a type-safe-ish way. */
export const perm = (resource: string, action: PermissionAction): string =>
  `${resource}:${action}`;
