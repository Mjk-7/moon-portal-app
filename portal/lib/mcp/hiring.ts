import { randomUUID } from 'crypto';

import { APPLY_PAGES } from '@/lib/hiring/applyPages';
import {
  STARTER_PREFIX,
  STARTER_TEMPLATES,
  starterById,
  usesMeetingLink,
} from '@/lib/hiring/emailTemplates';
import {
  FINAL_STEPS,
  finalStepMeta,
  finalStepOf,
  isFinalStep,
} from '@/lib/hiring/finalReview';
import {
  answerText,
  APPLICATION_STAGES,
  EMPLOYMENT_TYPES,
} from '@/lib/hiring/forms';
import {
  type Actor,
  actorFields,
  openingEvents,
  pushEvents,
} from '@/lib/hiring/history';
import { importApplications } from '@/lib/hiring/importApplications';
import { MAX_IMPORT_ROWS } from '@/lib/hiring/importRows';
import {
  deliverHiringEmails,
  HiringSendError,
  meetingHostFor,
  parseHiringSend,
  renderHiringEmails,
  resendHiringEmail,
  resolveMeetingHosts,
} from '@/lib/hiring/sendEmails';
import {
  countByStage,
  emptyStageCounts,
  extendTaskDeadline,
  hiringLeadProblem,
  isStage,
  moveApplication,
  moveFinalStep,
  parseOpeningInput,
  statusTimestamps,
  taskLinkFor,
  uniqueOpeningSlug,
} from '@/lib/hiring/server';
import {
  listHiringSkills,
  saveHiringSkill,
  SkillError,
} from '@/lib/hiring/skills/server';
import { TASK_PAGES } from '@/lib/hiring/taskPages';
import { applicationDueAt } from '@/lib/hiring/tasks';
import { db } from '@/lib/mongodb/db-client';
import type { SessionUser } from '@/lib/permissions/server';
import { nowIso } from '@/lib/workspace/server';
import type {
  ApplicationEvent,
  ApplicationFile,
  FormField,
  HiringEmail,
  HiringEmailTemplate,
  JobApplication,
  JobOpening,
  JobTask,
} from '@/models/hiring';
import {
  APPLICATION_STAGE,
  FORM_FIELD_TYPE,
  JOB_OPENING_STATUS,
} from '@/models/hiring';
import {
  type Company,
  type CompanyMember,
  MEMBER_STATUS,
} from '@/models/workspace';

import {
  companiesWith,
  type Tool,
  type ToolContext,
  ToolError,
} from './shared';

/*
 * Hiring tools for the Claude connector: job openings and their forms,
 * applicants, and emails to them. Each tool checks the person's hiring
 * permissions in the company it touches, like the hiring tab does.
 */

const MAX_LIST = 200;
/** A repeat of the same subject to the same person within this is skipped. */
const REPEAT_WINDOW_MS = 30 * 60 * 1000;

const STAGES = APPLICATION_STAGES as string[];
const FIELD_TYPES = Object.values(FORM_FIELD_TYPE);
const EDITABLE_STATUSES = [
  JOB_OPENING_STATUS.DRAFT,
  JOB_OPENING_STATUS.OPEN,
  JOB_OPENING_STATUS.CLOSED,
];

const canHire = async (user: SessionUser) =>
  (await companiesWith(user, 'hiring:read')).size > 0;

const clip = (value: string, max: number) =>
  value.length > max ? `${value.slice(0, max)}…` : value;

const links = (origin: string) => ({
  hiringTab: `${origin}/hiring`,
  applicant: (a: Pick<JobApplication, 'id' | 'companyId' | 'openingId'>) =>
    `${origin}/hiring?view=opening&company=${a.companyId}&opening=${a.openingId}&application=${a.id}`,
  apply: (slug: string) => `${origin}/apply/${slug}`,
  taskPreview: (openingId: string) => `${origin}/task/preview/${openingId}`,
  applyPreview: (openingId: string) => `${origin}/apply/preview/${openingId}`,
});

/* -------------------------------- lookups -------------------------------- */

/** A company by id or name among those where the person holds `permission`. */
export async function findCompany(
  user: SessionUser,
  ref: unknown,
  permission: string,
): Promise<Company> {
  const allowed = await companiesWith(user, permission);
  const companies = Array.from(allowed.values());
  if (!companies.length)
    throw new ToolError(
      `You don't have ${permission} in any company. Ask a company owner for a role with Hiring access.`,
    );
  const wanted = typeof ref === 'string' ? ref.trim().toLowerCase() : '';
  if (!wanted) {
    if (companies.length === 1) return companies[0];
    throw new ToolError(
      `Say which company: ${companies.map((c) => c.name).join(', ')}.`,
    );
  }
  const match = companies.find(
    (c) => c.id === ref || c.name.trim().toLowerCase() === wanted,
  );
  if (!match)
    throw new ToolError(
      `No company "${ref}" where you can do that. Yours: ${companies.map((c) => c.name).join(', ')}.`,
    );
  return match;
}

async function findOpening(
  user: SessionUser,
  ref: unknown,
  permission: string,
): Promise<{ opening: JobOpening; company: Company }> {
  if (typeof ref !== 'string' || !ref.trim())
    throw new ToolError('Give the opening id (from list_job_openings).');
  const opening: JobOpening | null = await db.jobOpening.findFirst({
    where: { id: ref.trim() },
  });
  const company = opening
    ? (await companiesWith(user, permission)).get(opening.companyId)
    : undefined;
  if (!opening || !company)
    throw new ToolError(
      `No opening "${ref}" that you can ${permission.endsWith('read') ? 'see' : 'change'}. Call list_job_openings to find it.`,
    );
  return { opening, company };
}

/** Applications by id, all in companies where the person holds `permission`. */
async function findApplications(
  user: SessionUser,
  refs: unknown,
  permission: string,
): Promise<JobApplication[]> {
  const ids = Array.isArray(refs)
    ? Array.from(
        new Set(refs.filter((r): r is string => typeof r === 'string')),
      )
    : typeof refs === 'string'
      ? [refs]
      : [];
  if (!ids.length)
    throw new ToolError('Give applicant ids (from list_applicants).');
  if (ids.length > 500)
    throw new ToolError('Work on at most 500 applicants at a time.');

  const applications: JobApplication[] = await db.jobApplication.findMany({
    where: { id: { in: ids } },
  });
  const allowed = await companiesWith(user, permission);
  const usable = applications.filter((a) => allowed.has(a.companyId));
  const missing = ids.filter((id) => !usable.some((a) => a.id === id));
  if (missing.length)
    throw new ToolError(
      `No applicant you can ${permission.endsWith('read') ? 'see' : 'change'} with id ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? '…' : ''}.`,
    );
  // Keep the order they were asked for.
  return ids.map((id) => usable.find((a) => a.id === id) as JobApplication);
}

/* --------------------------------- views --------------------------------- */

const openingSummary = (
  opening: JobOpening,
  company: Company | undefined,
  counts: Record<string, number>,
  context: ToolContext,
) => ({
  id: opening.id,
  title: opening.title,
  company: company?.name ?? null,
  status: opening.status,
  department: opening.department ?? null,
  location: opening.location ?? null,
  employmentType: opening.employmentType ?? null,
  questions: opening.fields?.length ?? 0,
  applicants: Object.fromEntries(
    Object.entries(counts).filter(([, n]) => n > 0),
  ),
  applyUrl:
    opening.status === JOB_OPENING_STATUS.OPEN ||
    opening.status === JOB_OPENING_STATUS.CLOSED
      ? links(context.origin).apply(opening.slug)
      : null,
});

const fieldView = (f: FormField) => ({
  id: f.id,
  label: f.label,
  type: f.type,
  required: !!f.required,
  ...(f.options?.length ? { options: f.options } : {}),
  ...(f.helpText ? { helpText: f.helpText } : {}),
});

/** Answers by question label. Files become a link into the portal. */
function answersView(
  application: JobApplication,
  fields: FormField[],
  context: ToolContext,
  maxLength: number,
  fromTask = false,
) {
  const out: Record<string, unknown> = {};
  const answers = fromTask
    ? application.taskSubmission?.answers
    : application.answers;
  for (const field of fields) {
    const value = answers?.[field.id];
    if (value === undefined || value === null || value === '') continue;
    if (field.type === FORM_FIELD_TYPE.FILE && typeof value === 'object') {
      out[field.label] = {
        file: (value as ApplicationFile).name,
        // Opens for people signed in to the portal with hiring access.
        link: `${context.origin}/api/hiring/applications/${application.id}/files/${field.id}${fromTask ? '?from=task' : ''}`,
      };
      continue;
    }
    out[field.label] = clip(answerText(value), maxLength);
  }
  return out;
}

/** The section of Final review they're in, for people in that stage. */
const finalStepView = (a: JobApplication) => {
  const step = finalStepOf(a);
  return step
    ? { finalStep: step, finalStepLabel: finalStepMeta(step).label }
    : {};
};

const applicantSummary = (
  a: JobApplication,
  fields: FormField[],
  context: ToolContext,
  task?: JobTask | null,
) => ({
  id: a.id,
  name: a.name,
  email: a.email,
  stage: a.stage,
  ...finalStepView(a),
  url: links(context.origin).applicant(a),
  appliedAt: a.submittedAt,
  lastEmail: a.lastEmail
    ? {
        subject: a.lastEmail.subject,
        status: a.lastEmail.status,
        at: a.lastEmail.at,
      }
    : null,
  answers: answersView(a, fields, context, 400),
  task: a.taskToken
    ? {
        link: taskLinkFor(context.origin, a.taskToken),
        sentAt: a.taskSentAt ?? null,
        dueAt: applicationDueAt(task, a)?.toISOString() ?? null,
        ...(a.taskDueOverride && { extended: true }),
        submittedAt: a.taskSubmission?.submittedAt ?? null,
      }
    : null,
});

/** The opening's task as Claude reads and writes it. */
const taskView = (task: JobTask | null | undefined) =>
  task
    ? {
        page: task.page ?? null,
        brief: task.brief,
        effort: task.effort ?? null,
        dueDays: task.dueDays ?? null,
        deliverables: task.deliverables,
        closing: task.closing ?? null,
        questions: task.fields.map(fieldView),
      }
    : null;

/** The task from tool input, in the shape parseOpeningInput expects. */
const taskInput = (raw: unknown) => {
  if (raw === null) return null;
  if (!raw || typeof raw !== 'object') return undefined;
  const t = raw as Record<string, unknown>;
  return { ...t, fields: t.questions ?? t.fields ?? [] };
};

/** A company member by user id, name or email, for the hiring lead. */
async function findLead(companyId: string, ref: unknown) {
  if (ref === null || ref === '') return null;
  if (typeof ref !== 'string') return undefined;
  const members: CompanyMember[] = await db.companyMember.findMany({
    where: { companyId, status: MEMBER_STATUS.ACTIVE },
  });
  const people: Array<{ id: string; name?: string; email?: string }> =
    await db.user.findMany({
      where: { id: { in: members.map((m) => m.userId) } },
      select: { id: true, name: true, email: true },
    });
  const wanted = ref.trim().toLowerCase();
  const match = people.filter(
    (p) =>
      p.id === ref.trim() ||
      p.email?.toLowerCase() === wanted ||
      p.name?.toLowerCase() === wanted ||
      p.name?.toLowerCase().split(/\s+/)[0] === wanted,
  );
  if (match.length !== 1)
    throw new ToolError(
      match.length
        ? `More than one member matches "${ref}". Use their email.`
        : `No member "${ref}" in this company. The hiring lead has to be a member.`,
    );
  return match[0].id;
}

/** The hiring lead as Claude reads it, with their booking link. */
async function leadView(opening: JobOpening, origin: string) {
  if (!opening.hiringLeadId) return null;
  const host = await meetingHostFor(origin, opening.hiringLeadId);
  const person = (await db.user.findFirst({
    where: { id: opening.hiringLeadId },
    select: { email: true },
  })) as { email?: string | null } | null;
  return {
    userId: host.userId,
    name: host.name,
    email: person?.email ?? null,
    meetingLink: host.link,
    ...(host.isNew && {
      note: 'Their booking page was just made with the default hours; they may want to set their availability on the Meet page.',
    }),
  };
}

const leadName = async (id: string | null | undefined) =>
  id
    ? ((
        (await db.user.findFirst({
          where: { id },
          select: { name: true },
        })) as { name?: string } | null
      )?.name ?? id)
    : null;

/* ---------------------------------- input --------------------------------- */

const questionSchema = {
  type: 'object',
  properties: {
    id: {
      type: 'string',
      description:
        'Keep the existing id when editing a question, so answers stay linked. Leave out for new questions.',
    },
    label: {
      type: 'string',
      description: 'The question as candidates see it.',
    },
    type: {
      type: 'string',
      enum: FIELD_TYPES,
      description:
        'SHORT_TEXT, LONG_TEXT (paragraph), EMAIL, PHONE, URL, NUMBER, DATE, SELECT (one choice), MULTI_SELECT, CHECKBOX (yes/no) or FILE (PDF, Word or image up to 4 MB, e.g. a resume).',
    },
    required: { type: 'boolean' },
    options: {
      type: 'array',
      items: { type: 'string' },
      description: 'The choices, for SELECT and MULTI_SELECT only.',
    },
    helpText: { type: 'string', description: 'A hint under the question.' },
    placeholder: { type: 'string' },
  },
  required: ['label', 'type'],
};

const openingProperties = {
  title: { type: 'string' },
  department: { type: 'string' },
  location: { type: 'string', description: 'e.g. "Remote" or "Hyderabad".' },
  employmentType: {
    type: 'string',
    description: `Usually one of: ${EMPLOYMENT_TYPES.join(', ')}.`,
  },
  description: {
    type: 'string',
    description:
      'A short summary at the top of the apply page: who you are and what the role is, in a few lines. Plain text; blank lines separate paragraphs.',
  },
  details: {
    type: 'string',
    description:
      'The rest of the job post, shown below the summary: requirements, responsibilities, nice-to-haves, pay and perks. Plain text or light Markdown; lines starting with "- " or "* " become bullets, a short line (or a **bold** or ## line) before them becomes a heading, and **text** is bold.',
  },
  applyPage: {
    type: 'string',
    enum: ['', ...Object.keys(APPLY_PAGES)],
    description:
      'A designed apply page instead of the standard one; empty string for the standard page. Its words come from the opening: the summary\'s first paragraph is the big headline (**bold** words in it get a marker circle), each details section (a ## heading and what follows) is a card, and a section that is only a numbered list is drawn as steps. film-slate: grainy paper, red marker notes, the showcase video in a film frame, and a section whose heading starts with "First Cut" as the highlight card.',
  },
  showcaseVideo: {
    type: 'string',
    description:
      'A YouTube link played as the showcase film at the top of a designed apply page; until there is one, the frame says it premieres soon. Empty string to clear.',
  },
  notes: {
    type: 'string',
    description:
      'Private notes for the hiring team, e.g. budget, who interviews, what to look for. Candidates never see them.',
  },
  screening: {
    type: 'string',
    description:
      'Screening requirements, private to the hiring team: what a candidate must show to be shortlisted (must-haves, deal-breakers, what strong looks like, how to weigh the answers). Read before screening anyone for this opening. Plain text; empty string to clear.',
  },
  questions: {
    type: 'array',
    items: questionSchema,
    maxItems: 40,
    description:
      'The application form. Name and email are always asked, so leave them out.',
  },
  hiringLead: {
    type: 'string',
    description:
      'The person candidates will work with: a company member by name, email or user id. Empty string to clear.',
  },
  replyToLead: {
    type: 'boolean',
    description:
      "Whether candidates' replies to emails go to the hiring lead (true, the default) or to the HR inbox (false, for HR emails).",
  },
  task: {
    type: ['object', 'null'],
    description:
      'The take-home task. Each candidate gets it on their own private page, sent with {{taskLink}} in an email (email_applicants). Passing it replaces the whole task, so call get_job_opening first and send every part you want to keep; null removes it.',
    properties: {
      page: {
        type: 'string',
        enum: Object.keys(TASK_PAGES),
        description:
          'A designed intro shown before the brief. Leave out for just the brief.',
      },
      brief: {
        type: 'string',
        description: 'The brief. Blank lines separate paragraphs.',
      },
      effort: { type: 'string', description: 'e.g. "About 3 to 4 hours".' },
      dueDays: {
        type: 'number',
        description:
          'Days after the first task email that it is due. Candidates can send again until then; without it they send once.',
      },
      deliverables: {
        type: 'array',
        items: {
          type: 'object',
          properties: { title: { type: 'string' }, body: { type: 'string' } },
          required: ['title'],
        },
        description: 'What to make, in order.',
      },
      closing: {
        type: 'string',
        description: 'A last line under the deliverables.',
      },
      questions: {
        type: 'array',
        items: questionSchema,
        description:
          'The submission form. Keep existing ids so answers stay linked. Name and email are known from the link.',
      },
    },
  },
};

/** A template by starter key, saved template id or name. */
async function findTemplate(companyId: string, ref: string) {
  const wanted = ref.trim().toLowerCase();
  const starter =
    starterById(ref) ??
    STARTER_TEMPLATES.find(
      (t) => t.key === wanted || t.name.toLowerCase() === wanted,
    );
  if (starter)
    return {
      id: `${STARTER_PREFIX}${starter.key}`,
      subject: starter.subject,
      body: starter.body,
      moveTo: starter.moveTo,
    };
  const saved: HiringEmailTemplate[] = await db.hiringEmailTemplate.findMany({
    where: { companyId },
  });
  const match = saved.find(
    (t) => t.id === ref || t.name.trim().toLowerCase() === wanted,
  );
  if (!match)
    throw new ToolError(
      `No template "${ref}". Call list_email_templates to see them.`,
    );
  return {
    id: match.id,
    subject: match.subject,
    body: match.body,
    moveTo: match.moveTo ?? null,
  };
}

/* ---------------------------------- tools --------------------------------- */

/** Whose decision a change was, which the history shows. */
const decidedBy = {
  type: 'string',
  enum: ['PERSON', 'CLAUDE'],
  description:
    "Whose decision this is; the history shows that name. PERSON when the person told you to do it to these people. CLAUDE when who it applies to came out of your own review (screening, a task review, an interview), even if they then said yes to your list. This changes only the name shown: still get the person's OK wherever you would otherwise.",
};

const claudeDecided = (args: Record<string, any> | undefined) =>
  args?.decidedBy === 'CLAUDE';

const actorOf = (
  user: SessionUser,
  args: Record<string, any> | undefined,
): Actor => ({ userId: user.id, byClaude: claudeDecided(args) });

export const HIRING_TOOLS: Tool[] = [
  {
    name: 'list_job_openings',
    title: 'List job openings',
    description:
      'Job openings in the companies where the person can see hiring, with how many applicants are in each stage and the public apply link. Archived openings are left out.',
    inputSchema: {
      type: 'object',
      properties: {
        company: {
          type: 'string',
          description: 'Company id or name (optional).',
        },
      },
    },
    annotations: { readOnlyHint: true },
    visible: canHire,
    run: async (user, args, context) => {
      const allowed = await companiesWith(user, 'hiring:read');
      const company =
        typeof args?.company === 'string' && args.company.trim()
          ? await findCompany(user, args.company, 'hiring:read')
          : null;
      const companyIds = company ? [company.id] : Array.from(allowed.keys());
      const openings: JobOpening[] = companyIds.length
        ? await db.jobOpening.findMany({
            where: {
              companyId: { in: companyIds },
              status: { notIn: [JOB_OPENING_STATUS.ARCHIVED] },
            },
            orderBy: { createdAt: 'desc' },
          })
        : [];
      const counts = await countByStage(openings.map((o) => o.id));
      return {
        openings: openings.map((o) =>
          openingSummary(
            o,
            allowed.get(o.companyId),
            counts[o.id] ?? emptyStageCounts(),
            context,
          ),
        ),
        hiringTab: links(context.origin).hiringTab,
      };
    },
  },
  {
    name: 'get_job_opening',
    title: 'Get a job opening',
    description:
      'One opening with its summary, full details, private notes and screening requirements (read them before screening its applicants), every question on its application form (with ids), its hiring lead (with their meeting link), its take-home task (brief, deliverables, due days and submission form), and applicant counts per stage.',
    inputSchema: {
      type: 'object',
      properties: { openingId: { type: 'string' } },
      required: ['openingId'],
    },
    annotations: { readOnlyHint: true },
    visible: canHire,
    run: async (user, args, context) => {
      const { opening, company } = await findOpening(
        user,
        args?.openingId,
        'hiring:read',
      );
      const counts = await countByStage([opening.id]);
      return {
        ...openingSummary(
          opening,
          company,
          counts[opening.id] ?? emptyStageCounts(),
          context,
        ),
        description: opening.description ?? null,
        details: opening.details ?? null,
        applyPage: opening.applyPage ?? null,
        showcaseVideo: opening.showcaseVideo ?? null,
        applyPreviewUrl: links(context.origin).applyPreview(opening.id),
        notes: opening.notes ?? null,
        screening: opening.screening ?? null,
        questions: (opening.fields ?? []).map(fieldView),
        hiringLead: await leadView(opening, context.origin),
        replyToLead: opening.replyToLead ?? true,
        task: taskView(opening.task),
        taskPreviewUrl: opening.task
          ? links(context.origin).taskPreview(opening.id)
          : null,
      };
    },
  },
  {
    name: 'create_job_opening',
    title: 'Create a job opening',
    description:
      'Creates a job opening with its application form. It starts as a draft, which only the hiring team sees. Show the person the title, summary, details and questions, and set publish to true only when they want it live; publishing makes the apply link work for anyone who has it.',
    inputSchema: {
      type: 'object',
      properties: {
        company: {
          type: 'string',
          description:
            'Company id or name. Optional when they hire for one company.',
        },
        ...openingProperties,
        publish: {
          type: 'boolean',
          description: 'True to open it for applications now.',
        },
      },
      required: ['title'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    visible: canHire,
    run: async (user, args, context) => {
      const company = await findCompany(user, args?.company, 'hiring:create');
      const { data, error } = parseOpeningInput({
        title: args?.title,
        department: args?.department,
        location: args?.location,
        employmentType: args?.employmentType,
        description: args?.description,
        details: args?.details,
        applyPage: args?.applyPage,
        showcaseVideo: args?.showcaseVideo,
        notes: args?.notes,
        screening: args?.screening,
        fields: args?.questions ?? [],
        task: taskInput(args?.task) ?? null,
        hiringLeadId: (await findLead(company.id, args?.hiringLead)) ?? null,
        ...(typeof args?.replyToLead === 'boolean' && {
          replyToLead: args.replyToLead,
        }),
        status: args?.publish
          ? JOB_OPENING_STATUS.OPEN
          : JOB_OPENING_STATUS.DRAFT,
      });
      if (error || !data.title)
        throw new ToolError(error ?? 'Give the opening a title.');

      const now = nowIso();
      const opening: JobOpening = await db.jobOpening.create({
        data: {
          companyId: company.id,
          title: data.title,
          slug: await uniqueOpeningSlug(data.title),
          department: data.department ?? null,
          location: data.location ?? null,
          employmentType: data.employmentType ?? null,
          description: data.description ?? null,
          details: data.details ?? null,
          applyPage: data.applyPage ?? null,
          showcaseVideo: data.showcaseVideo ?? null,
          notes: data.notes ?? null,
          screening: data.screening ?? null,
          status: data.status,
          fields: data.fields ?? [],
          task: data.task ?? null,
          hiringLeadId: data.hiringLeadId ?? null,
          replyToLead: data.replyToLead ?? true,
          createdById: user.id,
          history: [{ type: 'CREATED', at: now, byUserId: user.id }],
          publishedAt: null,
          closedAt: null,
          ...statusTimestamps(data.status),
          createdAt: now,
          updatedAt: now,
        },
      });
      const dropped =
        (Array.isArray(args?.questions) ? args.questions.length : 0) -
        (opening.fields?.length ?? 0);
      return {
        opening: {
          ...openingSummary(opening, company, emptyStageCounts(), context),
          questions: opening.fields.map(fieldView),
          applyPage: opening.applyPage ?? null,
          applyPreviewUrl: links(context.origin).applyPreview(opening.id),
        },
        ...(dropped > 0 && {
          note: `${dropped} question(s) were left out: each needs a label and a known type, and choice questions need options.`,
        }),
        hiringTab: links(context.origin).hiringTab,
      };
    },
  },
  {
    name: 'update_job_opening',
    title: 'Update a job opening',
    description:
      'Changes an opening: its details, its form, its hiring lead, its take-home task, or its status (DRAFT, OPEN to accept applications, CLOSED to stop them). `questions` replaces the whole form and `task` the whole task, so pass every part you want to keep, with question ids. Call get_job_opening first.',
    inputSchema: {
      type: 'object',
      properties: {
        openingId: { type: 'string' },
        ...openingProperties,
        status: { type: 'string', enum: EDITABLE_STATUSES },
        decidedBy,
      },
      required: ['openingId'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    visible: canHire,
    run: async (user, args, context) => {
      const { opening, company } = await findOpening(
        user,
        args?.openingId,
        'hiring:edit',
      );
      if (args?.status && !EDITABLE_STATUSES.includes(args.status))
        throw new ToolError('Status can be DRAFT, OPEN or CLOSED.');
      const input: Record<string, unknown> = {};
      for (const key of [
        'title',
        'department',
        'location',
        'employmentType',
        'description',
        'details',
        'applyPage',
        'showcaseVideo',
        'notes',
        'screening',
        'status',
        'replyToLead',
      ])
        if (args?.[key] !== undefined) input[key] = args[key];
      if (args?.questions !== undefined) input.fields = args.questions;
      if (args?.task !== undefined) {
        const task = taskInput(args.task);
        if (task === undefined)
          throw new ToolError('Pass task as an object, or null to remove it.');
        input.task = task;
      }
      if (args?.hiringLead !== undefined)
        input.hiringLeadId = await findLead(opening.companyId, args.hiringLead);
      if (!Object.keys(input).length)
        throw new ToolError('Say what to change.');

      const { data, error } = parseOpeningInput(input);
      if (error) throw new ToolError(error);
      const leadProblem = await hiringLeadProblem(
        opening.companyId,
        data.hiringLeadId,
      );
      if (leadProblem) throw new ToolError(leadProblem);
      const statusChanged = !!data.status && data.status !== opening.status;
      const updated: JobOpening = await db.jobOpening.update({
        where: { id: opening.id },
        data: {
          ...data,
          ...(statusChanged && statusTimestamps(data.status, opening)),
          ...pushEvents(openingEvents(opening, data, actorOf(user, args))),
          updatedAt: nowIso(),
        },
      });
      const counts = await countByStage([opening.id]);
      return {
        opening: {
          ...openingSummary(
            updated,
            company,
            counts[opening.id] ?? emptyStageCounts(),
            context,
          ),
          screening: updated.screening ?? null,
          questions: (updated.fields ?? []).map(fieldView),
          applyPage: updated.applyPage ?? null,
          showcaseVideo: updated.showcaseVideo ?? null,
          applyPreviewUrl: links(context.origin).applyPreview(updated.id),
          hiringLead: await leadName(updated.hiringLeadId),
          replyToLead: updated.replyToLead ?? true,
          task: taskView(updated.task),
          taskPreviewUrl: updated.task
            ? links(context.origin).taskPreview(updated.id)
            : null,
        },
      };
    },
  },
  {
    name: 'list_applicants',
    title: 'List applicants',
    description:
      "Applicants to one opening, newest first, with their stage, last email, task due date and answers (long answers are shortened; get_applicant has them in full). Filter by stage or by words in their name or email. Each has a url that opens them in the Hiring panel. Also returns the opening's screening requirements: when screening (shortlisting or rejecting), judge every applicant against them, and say which requirement decided it. When there are none, ask the person what to screen for and offer to save it with update_job_opening.",
    inputSchema: {
      type: 'object',
      properties: {
        openingId: { type: 'string' },
        stage: { type: 'string', enum: STAGES },
        search: { type: 'string', description: 'Words in name or email.' },
        limit: {
          type: 'number',
          description: `How many to return, up to ${MAX_LIST}. Default 50.`,
        },
      },
      required: ['openingId'],
    },
    annotations: { readOnlyHint: true },
    visible: canHire,
    run: async (user, args, context) => {
      const { opening } = await findOpening(
        user,
        args?.openingId,
        'hiring:read',
      );
      if (args?.stage && !isStage(args.stage))
        throw new ToolError(`Stage is one of ${STAGES.join(', ')}.`);
      const applications: JobApplication[] = await db.jobApplication.findMany({
        where: {
          openingId: opening.id,
          ...(args?.stage ? { stage: args.stage } : {}),
        },
        orderBy: { submittedAt: 'desc' },
      });
      const words =
        typeof args?.search === 'string'
          ? args.search.toLowerCase().split(/\s+/).filter(Boolean)
          : [];
      const matching = applications.filter((a) =>
        words.every((w: string) =>
          `${a.name} ${a.email}`.toLowerCase().includes(w),
        ),
      );
      const limit = Math.min(Math.max(Number(args?.limit) || 50, 1), MAX_LIST);
      return {
        opening: { id: opening.id, title: opening.title },
        screening:
          opening.screening ??
          'None yet. Ask the person what candidates must show before screening, and save it with update_job_opening (screening).',
        total: matching.length,
        applicants: matching
          .slice(0, limit)
          .map((a) =>
            applicantSummary(a, opening.fields ?? [], context, opening.task),
          ),
      };
    },
  },
  {
    name: 'get_applicant',
    title: 'Get an applicant',
    description:
      "One applicant's full answers, the team's private notes, their history (who moved them and when) and every email they were sent with its delivery status, plus a url that opens them in the Hiring panel.",
    inputSchema: {
      type: 'object',
      properties: { applicationId: { type: 'string' } },
      required: ['applicationId'],
    },
    annotations: { readOnlyHint: true },
    visible: canHire,
    run: async (user, args, context) => {
      const [application] = await findApplications(
        user,
        args?.applicationId,
        'hiring:read',
      );
      const [opening, emails]: [JobOpening | null, HiringEmail[]] =
        await Promise.all([
          db.jobOpening.findFirst({ where: { id: application.openingId } }),
          db.hiringEmail.findMany({
            where: { applicationId: application.id },
            orderBy: { sentAt: 'desc' },
          }),
        ]);
      const people: Array<{ id: string; name?: string }> =
        await db.user.findMany({
          where: {
            id: {
              in: Array.from(
                new Set(
                  [
                    ...(application.history ?? []).map((e) => e.byUserId),
                    ...emails.map((e) => e.sentById),
                  ].filter((id): id is string => !!id),
                ),
              ),
            },
          },
          select: { id: true, name: true },
        });
      const nameOf = (id?: string | null) =>
        people.find((p) => p.id === id)?.name ?? null;

      return {
        id: application.id,
        name: application.name,
        email: application.email,
        stage: application.stage,
        ...finalStepView(application),
        url: links(context.origin).applicant(application),
        opening: opening
          ? {
              id: opening.id,
              title: opening.title,
              screening: opening.screening ?? null,
            }
          : null,
        appliedAt: application.submittedAt,
        answers: answersView(application, opening?.fields ?? [], context, 5000),
        task: opening?.task
          ? {
              link: application.taskToken
                ? taskLinkFor(context.origin, application.taskToken)
                : null,
              sentAt: application.taskSentAt ?? null,
              dueAt:
                applicationDueAt(opening.task, application)?.toISOString() ??
                null,
              extended: !!application.taskDueOverride,
              submittedAt: application.taskSubmission?.submittedAt ?? null,
              answers: application.taskSubmission
                ? answersView(
                    application,
                    opening.task.fields,
                    context,
                    5000,
                    true,
                  )
                : null,
            }
          : null,
        notes: application.notes ?? null,
        history: (application.history ?? []).map((e) => ({
          type: e.type,
          at: e.at,
          by: e.byClaude ? 'Claude' : nameOf(e.byUserId),
          ...(e.to ? { to: e.to } : {}),
          ...(e.text ? { text: e.text } : {}),
        })),
        emails: emails.map((e) => ({
          id: e.id,
          subject: e.subject,
          status: e.status,
          sentAt: e.sentAt,
          sentBy: e.byClaude ? 'Claude' : nameOf(e.sentById),
          ...(e.error ? { error: e.error } : {}),
        })),
      };
    },
  },
  {
    name: 'move_applicants',
    title: 'Move applicants to a stage',
    description: `Moves applicants to a stage in the pipeline (${STAGES.join(' → ')}). This doesn't email them; use email_applicants for that, which can also move them. FINAL_REVIEW has sections, picked with finalStep: ${FINAL_STEPS.map((s) => `${s.value} (${s.label})`).join(', ')}. People start in ${FINAL_STEPS[0].value}.`,
    inputSchema: {
      type: 'object',
      properties: {
        applicationIds: { type: 'array', items: { type: 'string' } },
        stage: { type: 'string', enum: STAGES },
        finalStep: {
          type: 'string',
          enum: FINAL_STEPS.map((s) => s.value),
          description: 'Only with stage FINAL_REVIEW.',
        },
        decidedBy,
      },
      required: ['applicationIds', 'stage', 'decidedBy'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    visible: canHire,
    run: async (user, args) => {
      if (!isStage(args?.stage))
        throw new ToolError(`Stage is one of ${STAGES.join(', ')}.`);
      const finalStep = args.finalStep ?? null;
      if (
        finalStep !== null &&
        (!isFinalStep(finalStep) ||
          args.stage !== APPLICATION_STAGE.FINAL_REVIEW)
      )
        throw new ToolError(
          `finalStep goes with stage FINAL_REVIEW and is one of ${FINAL_STEPS.map((s) => s.value).join(', ')}.`,
        );
      const applications = await findApplications(
        user,
        args?.applicationIds,
        'hiring:edit',
      );
      const moved = await Promise.all(
        applications.map(async (a) => {
          const updated = await moveApplication(
            a,
            args.stage,
            user.id,
            claudeDecided(args),
          );
          return finalStep
            ? moveFinalStep(updated, finalStep, user.id, claudeDecided(args))
            : updated;
        }),
      );
      return {
        moved: moved.map((a) => ({
          id: a.id,
          name: a.name,
          stage: a.stage,
          ...finalStepView(a),
        })),
      };
    },
  },
  {
    name: 'add_applicant_note',
    title: 'Add a note to an applicant',
    description:
      "Adds a private note to an applicant, e.g. a summary of their answers or how a call went. Only the hiring team sees notes; they're added below any existing notes.",
    inputSchema: {
      type: 'object',
      properties: {
        applicationId: { type: 'string' },
        note: { type: 'string' },
        decidedBy: {
          ...decidedBy,
          description:
            'CLAUDE when the note is your own review (screening, a task, an interview); PERSON when it is what the person told you to write. Shown in the history.',
        },
      },
      required: ['applicationId', 'note', 'decidedBy'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    visible: canHire,
    run: async (user, args) => {
      const [application] = await findApplications(
        user,
        args?.applicationId,
        'hiring:edit',
      );
      const note =
        typeof args?.note === 'string' ? args.note.trim().slice(0, 4000) : '';
      if (!note) throw new ToolError('Write the note first.');
      const at = nowIso();
      const notes = [application.notes?.trim(), note]
        .filter(Boolean)
        .join('\n\n')
        .slice(-10000);
      const event: ApplicationEvent = {
        type: 'NOTE',
        at,
        ...actorFields(actorOf(user, args)),
        text: `Added a note: ${clip(note, 120)}`,
      };
      await db.jobApplication.update({
        where: { id: application.id },
        data: { notes, updatedAt: at, history: { push: event } },
      });
      return { id: application.id, notes };
    },
  },
  {
    name: 'import_applicants',
    title: 'Import applicants from a sheet',
    description: `Adds people who applied earlier, e.g. the rows of a Google Form's response sheet, to an opening. Nobody is emailed. Before importing, show the person how the sheet's columns map to the opening's questions and how many rows there are. Send up to ${MAX_IMPORT_ROWS} rows per call. People already in the opening are skipped, and when someone appears twice the later row is kept.`,
    inputSchema: {
      type: 'object',
      properties: {
        openingId: { type: 'string' },
        rows: {
          type: 'array',
          maxItems: MAX_IMPORT_ROWS,
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              email: { type: 'string' },
              appliedAt: {
                type: 'string',
                description:
                  'When they applied, ISO 8601 with the sheet’s time zone, e.g. 2025-03-15T14:45:00+05:30. Read the sheet’s date order (day or month first) from its values.',
              },
              stage: {
                type: 'string',
                description: `${STAGES.join(', ')}, or the sheet's own status words such as "Rejected" or "HR round".`,
              },
              notes: { type: 'string', description: 'Private notes.' },
              answers: {
                type: 'object',
                additionalProperties: true,
                description:
                  'Answers by question id or label. Columns that match no question are added to the notes.',
              },
            },
            required: ['email'],
          },
        },
        stage: {
          type: 'string',
          enum: STAGES,
          description: 'Stage for rows without their own. Default APPLIED.',
        },
        source: {
          type: 'string',
          description:
            'Where the rows came from, e.g. the sheet’s name. Shown in their history.',
        },
      },
      required: ['openingId', 'rows'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    visible: canHire,
    run: async (user, args, context) => {
      const { opening } = await findOpening(
        user,
        args?.openingId,
        'hiring:edit',
      );
      if (opening.status === JOB_OPENING_STATUS.ARCHIVED)
        throw new ToolError('This opening is archived.');
      if (!Array.isArray(args?.rows) || !args.rows.length)
        throw new ToolError('Give the rows to import.');
      if (args.rows.length > MAX_IMPORT_ROWS)
        throw new ToolError(
          `Send at most ${MAX_IMPORT_ROWS} rows per call, then the next ones.`,
        );
      if (args?.stage !== undefined && !isStage(args.stage))
        throw new ToolError(`Stage is one of ${STAGES.join(', ')}.`);

      const result = await importApplications(
        user.id,
        opening,
        args.rows.map((r: Record<string, unknown>) => ({
          ...r,
          submittedAt: r?.appliedAt ?? r?.submittedAt,
        })),
        {
          defaultStage: args?.stage ?? APPLICATION_STAGE.APPLIED,
          source:
            typeof args?.source === 'string'
              ? args.source.trim().slice(0, 120) || null
              : null,
        },
      );
      return {
        opening: { id: opening.id, title: opening.title },
        imported: result.imported,
        skipped: result.skipped,
        hiringTab: links(context.origin).hiringTab,
      };
    },
  },
  {
    name: 'list_email_templates',
    title: 'List email templates',
    description:
      "The email templates for a company's candidates: the starters (rejection, task, task reminder, interview, offer) and the ones the company saved. Placeholders {{firstName}}, {{name}}, {{role}}, {{company}}, {{sender}}, {{meetingLink}} (a booking link, see email_applicants), {{taskLink}} and {{taskDue}} are filled in per person; parts in [square brackets] are notes to replace before sending.",
    inputSchema: {
      type: 'object',
      properties: {
        company: {
          type: 'string',
          description: 'Company id or name (optional).',
        },
      },
    },
    annotations: { readOnlyHint: true },
    visible: canHire,
    run: async (user, args) => {
      const company = await findCompany(user, args?.company, 'hiring:read');
      const saved: HiringEmailTemplate[] =
        await db.hiringEmailTemplate.findMany({
          where: { companyId: company.id },
          orderBy: { name: 'asc' },
        });
      return {
        company: company.name,
        templates: [
          ...STARTER_TEMPLATES.map((t) => ({
            id: t.key,
            name: t.name,
            subject: t.subject,
            body: t.body,
            moveTo: t.moveTo,
          })),
          ...saved.map((t) => ({
            id: t.id,
            name: t.name,
            subject: t.subject,
            body: t.body,
            moveTo: t.moveTo ?? null,
          })),
        ],
      };
    },
  },
  {
    name: 'email_applicants',
    title: 'Email applicants',
    description: `Emails applicants of one company, each their own copy with {{placeholders}} filled in, from careers@ the company's domain. Replies go to the opening's hiring lead (or the person sending, when it has none), or to the HR inbox when the opening's replyToLead is off; replyToLead here overrides that for one send. {{meetingLink}} puts in a booking link (prefilled for each candidate) so candidates can pick an interview time; whose link is meetingLinkOf, and when the email has {{meetingLink}} you MUST first ask the person whose link to use (the hiring lead's, their own or someone else's): a call without meetingLinkOf returns the choices instead of sending. {{taskDue}} puts in when each candidate's task is due (after any extension). {{taskLink}} puts in each candidate's own private task page for the opening's task (see get_job_opening); the due date counts from the first email that has it. Give a template (from list_email_templates) or a subject and body; a template's stage suggestion is used unless you set moveTo. ALWAYS call with dryRun true first, show the person the subject, a preview and how many people it goes to, and send (dryRun false) only after they say yes: emails can't be unsent. Anyone sent the same subject in the last 30 minutes is skipped.`,
    inputSchema: {
      type: 'object',
      properties: {
        applicationIds: { type: 'array', items: { type: 'string' } },
        template: {
          type: 'string',
          description: 'Template id or name, e.g. "rejection".',
        },
        subject: {
          type: 'string',
          description: 'Overrides the template subject.',
        },
        body: {
          type: 'string',
          description: 'Plain text. Overrides the template body.',
        },
        moveTo: {
          type: 'string',
          enum: [...STAGES, 'NONE'],
          description:
            'Stage to move everyone the email reached to. NONE leaves them where they are.',
        },
        replyToLead: {
          type: 'boolean',
          description:
            "True sends replies to the hiring lead, false to the HR inbox (for HR emails). Leave it out to follow each opening's setting.",
        },
        replyTo: {
          type: 'string',
          description:
            'An exact address for replies, only when the person asks for one. Overrides replyToLead.',
        },
        meetingLinkOf: {
          type: 'string',
          description:
            'Whose booking link fills {{meetingLink}}: "lead" for each opening\'s hiring lead, "me" for the person you work for, or a company member by name, email or user id. Required when the email uses {{meetingLink}}; ask the person which they want, never guess.',
        },
        dryRun: {
          type: 'boolean',
          description: 'True to preview without sending.',
        },
        decidedBy,
      },
      required: ['applicationIds', 'dryRun', 'decidedBy'],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: true,
    },
    visible: canHire,
    run: async (user, args, context) => {
      const applications = await findApplications(
        user,
        args?.applicationIds,
        'hiring:edit',
      );
      const template =
        typeof args?.template === 'string' && args.template.trim()
          ? await findTemplate(applications[0].companyId, args.template)
          : null;
      const moveTo =
        args?.moveTo === 'NONE'
          ? null
          : args?.moveTo !== undefined
            ? args.moveTo
            : (template?.moveTo ?? null);
      const subject = args?.subject ?? template?.subject;
      const body = args?.body ?? template?.body;
      const companyId = applications[0].companyId;
      const meetingRef =
        typeof args?.meetingLinkOf === 'string'
          ? args.meetingLinkOf.trim()
          : '';
      const needsMeeting =
        typeof subject === 'string' &&
        typeof body === 'string' &&
        usesMeetingLink(subject, body);

      // Whose link goes in is the person's call, so ask before choosing.
      if (needsMeeting && !meetingRef) {
        const openings: JobOpening[] = await db.jobOpening.findMany({
          where: {
            id: {
              in: Array.from(new Set(applications.map((a) => a.openingId))),
            },
          },
        });
        const leads = await Promise.all(
          openings.map(async (o) => ({
            opening: o.title,
            hiringLead: await leadView(o, context.origin),
          })),
        );
        const mine = await meetingHostFor(context.origin, user.id);
        return {
          needsAnswer: true,
          question:
            'This email has {{meetingLink}}. Ask the person whose booking link candidates should get, then call again with meetingLinkOf. Nothing was sent.',
          choices: {
            lead: leads.map((l) =>
              l.hiringLead
                ? {
                    opening: l.opening,
                    name: l.hiringLead.name,
                    link: l.hiringLead.meetingLink,
                  }
                : {
                    opening: l.opening,
                    name: null,
                    note: 'No hiring lead yet; set one with set_hiring_lead to use "lead".',
                  },
            ),
            me: { name: mine.name, link: mine.link },
            someoneElse:
              'Any company member by name or email (see get_hiring_lead for the members).',
          },
        };
      }
      const meetingLinkFrom = !meetingRef
        ? null
        : meetingRef.toLowerCase() === 'lead'
          ? 'lead'
          : ['me', 'sender', 'mine', 'myself'].includes(
                meetingRef.toLowerCase(),
              )
            ? 'sender'
            : await findLead(companyId, meetingRef);

      const { send, error } = parseHiringSend({
        ids: applications.map((a) => a.id),
        subject,
        body,
        templateId: template?.id ?? null,
        moveTo,
        replyTo: args?.replyTo,
        replyToLead: args?.replyToLead,
        meetingLinkFrom,
        sendId: `mcp-${randomUUID()}`,
      });
      if (error) throw new ToolError(error);

      try {
        if (args?.dryRun !== false) {
          const emails = await renderHiringEmails(
            { ...user, origin: context.origin },
            applications,
            send,
          );
          const meeting = needsMeeting
            ? await resolveMeetingHosts(
                { ...user, origin: context.origin },
                companyId,
                await db.jobOpening.findMany({
                  where: {
                    id: {
                      in: Array.from(
                        new Set(applications.map((a) => a.openingId)),
                      ),
                    },
                  },
                }),
                send.meetingLinkFrom,
              )
            : null;
          return {
            dryRun: true,
            recipients: applications.length,
            moveTo: send.moveTo,
            ...(meeting && {
              meetingLink: Array.from(
                new Map(
                  Array.from(meeting.values()).map((h) => [
                    h.userId,
                    {
                      name: h.name,
                      link: h.link,
                      ...(h.isNew && {
                        note: 'Their booking page was just made with the default hours.',
                      }),
                    },
                  ]),
                ).values(),
              ),
            }),
            from: emails[0].from,
            replyTo: Array.from(new Set(emails.map((e) => e.replyTo))).join(
              ', ',
            ),
            previews: emails.slice(0, 3).map((e) => ({
              to: e.to,
              subject: e.subject,
              text: e.text,
            })),
            ...(/\[[^\]\n]{3,}\]/.test(send.body) && {
              warning:
                'The body still has [square bracket] notes to replace before sending.',
            }),
          };
        }
        const result = await deliverHiringEmails(
          { ...user, origin: context.origin },
          applications,
          { ...send, byClaude: claudeDecided(args) },
          {
            skipRecentMs: REPEAT_WINDOW_MS,
          },
        );
        return {
          sent: result.sent,
          failed: result.failures,
          skipped: result.skipped,
          movedTo: result.sent ? send.moveTo : null,
        };
      } catch (err) {
        if (err instanceof HiringSendError) throw new ToolError(err.message);
        throw err;
      }
    },
  },
  {
    name: 'extend_task_deadline',
    title: "Extend an applicant's task deadline",
    description:
      'Gives one or more applicants more time for their take-home task: a new due date (dueAt) or extra days (days, added to their current due date, or to today when it has passed). Only those applicants change; the opening\'s due days stay as they are. They can send their task, or send it again, until the new date. Nobody is emailed: offer to send the "Task reminder" template with email_applicants, which tells them the new date ({{taskDue}}).',
    inputSchema: {
      type: 'object',
      properties: {
        applicationIds: { type: 'array', items: { type: 'string' } },
        dueAt: {
          type: 'string',
          description:
            'The new due date, YYYY-MM-DD (the end of that day) or an ISO 8601 time.',
        },
        days: {
          type: 'number',
          description: 'Or: how many days to add. Use one of dueAt or days.',
        },
        decidedBy,
      },
      required: ['applicationIds'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    visible: canHire,
    run: async (user, args, context) => {
      if (args?.dueAt === undefined && args?.days === undefined)
        throw new ToolError('Give dueAt (a date) or days.');
      const applications = await findApplications(
        user,
        args?.applicationIds,
        'hiring:edit',
      );
      const openings: JobOpening[] = await db.jobOpening.findMany({
        where: {
          id: { in: Array.from(new Set(applications.map((a) => a.openingId))) },
        },
      });
      const results = await Promise.all(
        applications.map(async (a) => {
          const opening = openings.find((o) => o.id === a.openingId);
          const { application, from, error } = await extendTaskDeadline(
            a,
            opening ?? { task: null },
            { dueAt: args?.dueAt, days: args?.days },
            user.id,
            claudeDecided(args),
          );
          return {
            id: a.id,
            name: a.name,
            ...(error
              ? { error }
              : {
                  wasDue: from?.toISOString() ?? null,
                  nowDue: application?.taskDueOverride ?? null,
                  taskLink: a.taskToken
                    ? taskLinkFor(context.origin, a.taskToken)
                    : null,
                }),
          };
        }),
      );
      return {
        extended: results.filter((r) => !('error' in r)),
        failed: results.filter((r) => 'error' in r),
        next: 'Nobody was emailed. To tell them, use email_applicants with the "Task reminder" template (dryRun first).',
      };
    },
  },
  {
    name: 'resend_applicant_email',
    title: 'Send an applicant email again',
    description:
      'Sends an email an applicant already got once more, word for word: when it bounced, failed, or they say they never saw it. Give the emailId from get_applicant\'s emails, or leave it out for their latest email. To remind them about their task with its current due date instead, use email_applicants with the "Task reminder" template. ALWAYS call with dryRun true first and show the person what goes out; send only after they say yes.',
    inputSchema: {
      type: 'object',
      properties: {
        applicationId: { type: 'string' },
        emailId: {
          type: 'string',
          description: 'Which email (from get_applicant). Default: the latest.',
        },
        dryRun: { type: 'boolean' },
      },
      required: ['applicationId', 'dryRun'],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: true,
    },
    visible: canHire,
    run: async (user, args) => {
      const [application] = await findApplications(
        user,
        args?.applicationId,
        'hiring:edit',
      );
      const emails: HiringEmail[] = await db.hiringEmail.findMany({
        where: { applicationId: application.id },
        orderBy: { sentAt: 'desc' },
      });
      const email =
        typeof args?.emailId === 'string' && args.emailId.trim()
          ? emails.find((e) => e.id === args.emailId.trim())
          : emails[0];
      if (!email)
        throw new ToolError(
          emails.length
            ? `No email "${args.emailId}" for ${application.name}. Call get_applicant to see their emails.`
            : `${application.name} hasn't been emailed yet. Use email_applicants.`,
        );
      if (args?.dryRun !== false)
        return {
          dryRun: true,
          to: application.email,
          subject: email.subject,
          firstSentAt: email.sentAt,
          lastStatus: email.status,
          text: email.text,
        };
      try {
        const sendId = `mcp-resend-${randomUUID()}`.slice(0, 64);
        const result = await resendHiringEmail(
          user,
          email,
          application,
          sendId,
        );
        return {
          sent: true,
          to: result.email.to,
          subject: result.email.subject,
        };
      } catch (err) {
        if (err instanceof HiringSendError) throw new ToolError(err.message);
        throw err;
      }
    },
  },
  {
    name: 'get_hiring_lead',
    title: "Get an opening's hiring lead",
    description:
      "An opening's hiring lead (name, email and their booking link for interviews) and the company members who could lead it instead. Use it before an interview email to show the person whose meeting link would go out.",
    inputSchema: {
      type: 'object',
      properties: { openingId: { type: 'string' } },
      required: ['openingId'],
    },
    annotations: { readOnlyHint: true },
    visible: canHire,
    run: async (user, args, context) => {
      const { opening } = await findOpening(
        user,
        args?.openingId,
        'hiring:read',
      );
      const members: CompanyMember[] = await db.companyMember.findMany({
        where: { companyId: opening.companyId, status: MEMBER_STATUS.ACTIVE },
      });
      const people: Array<{ id: string; name?: string; email?: string }> =
        await db.user.findMany({
          where: { id: { in: members.map((m) => m.userId) } },
          select: { id: true, name: true, email: true },
        });
      return {
        opening: { id: opening.id, title: opening.title },
        hiringLead: await leadView(opening, context.origin),
        you: user.id,
        members: people.map((p) => ({
          userId: p.id,
          name: p.name ?? null,
          email: p.email ?? null,
        })),
      };
    },
  },
  {
    name: 'set_hiring_lead',
    title: "Assign or switch an opening's hiring lead",
    description:
      'Makes a company member the hiring lead of an opening: the person candidates work with, whose address takes replies (when replyToLead is on) and whose booking link interview emails can use. Empty string removes the lead. Confirm the person first.',
    inputSchema: {
      type: 'object',
      properties: {
        openingId: { type: 'string' },
        lead: {
          type: 'string',
          description:
            'A company member by name, email or user id; "me" for the person you work for; empty string for nobody.',
        },
      },
      required: ['openingId', 'lead'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    visible: canHire,
    run: async (user, args, context) => {
      const { opening } = await findOpening(
        user,
        args?.openingId,
        'hiring:edit',
      );
      if (typeof args?.lead !== 'string')
        throw new ToolError('Say who leads it, or "" for nobody.');
      const ref = args.lead.trim();
      const leadId = ['me', 'myself'].includes(ref.toLowerCase())
        ? user.id
        : await findLead(opening.companyId, ref);
      const problem = await hiringLeadProblem(opening.companyId, leadId);
      if (problem) throw new ToolError(problem);
      const before = await leadName(opening.hiringLeadId);
      const updated: JobOpening = await db.jobOpening.update({
        where: { id: opening.id },
        data: {
          hiringLeadId: leadId ?? null,
          updatedAt: nowIso(),
          ...pushEvents(
            openingEvents(
              opening,
              { hiringLeadId: leadId ?? null },
              { userId: user.id },
            ),
          ),
        },
      });
      return {
        opening: { id: updated.id, title: updated.title },
        was: before,
        hiringLead: await leadView(updated, context.origin),
      };
    },
  },
  {
    name: 'list_hiring_skills',
    title: 'List hiring skills',
    description:
      "The Claude skills a company's hiring leads install from the Skills page of the Hiring space (e.g. screen-applicants), with their SKILL.md and usage tips. Read one before updating it with save_hiring_skill.",
    inputSchema: {
      type: 'object',
      properties: {
        company: {
          type: 'string',
          description: 'Company id or name (optional).',
        },
      },
    },
    annotations: { readOnlyHint: true },
    visible: canHire,
    run: async (user, args, context) => {
      const company = await findCompany(user, args?.company, 'hiring:read');
      return {
        company: company.name,
        skills: await listHiringSkills(company.id),
        skillsPage: `${context.origin}/hiring?view=skills`,
      };
    },
  },
  {
    name: 'save_hiring_skill',
    title: 'Save a hiring skill for the team',
    description:
      'Publishes a Claude skill to the Skills page of the Hiring space, so every hiring lead in the company can install it on their own Claude (download for the Claude app, or a copyable command for Claude Code). Give the whole SKILL.md (frontmatter with name and description, then the instructions) and a few tips on using it, one per line. A skill with the same name is replaced, which is how to update one. Whenever you create or change a hiring skill with the person, offer to save it here too.',
    inputSchema: {
      type: 'object',
      properties: {
        company: {
          type: 'string',
          description: 'Company id or name (optional when they hire for one).',
        },
        skill: {
          type: 'string',
          description: 'The whole SKILL.md, frontmatter included.',
        },
        tips: {
          type: 'string',
          description:
            'How to get the most out of it: example asks, what to set up first. One tip per line. Leave out to keep the current tips.',
        },
      },
      required: ['skill'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    visible: canHire,
    run: async (user, args, context) => {
      const company = await findCompany(user, args?.company, 'hiring:edit');
      try {
        const { skill, created } = await saveHiringSkill(company.id, user.id, {
          body: args?.skill,
          tips: args?.tips,
        });
        return {
          saved: skill.name,
          created,
          skillsPage: `${context.origin}/hiring?view=skills&company=${company.id}`,
        };
      } catch (err) {
        if (err instanceof SkillError) throw new ToolError(err.message);
        throw err;
      }
    },
  },
];
