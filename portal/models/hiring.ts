import {
  type BaseModel,
  createCrudSchemas,
  type DateValue,
  type Loose,
  type Nullable,
} from './shared/base';

/*
 * Hiring: a company publishes job openings, each with its own application
 * form, and candidates apply through a public page. HR then moves each
 * application through the pipeline.
 *
 * Like the workspace collections, references (companyId, openingId, …) are
 * stored as plain strings.
 */

export enum JOB_OPENING_STATUS {
  /** Being written; the apply page is not reachable yet. */
  DRAFT = 'DRAFT',
  /** Accepting applications. */
  OPEN = 'OPEN',
  /** The apply page says applications are closed. */
  CLOSED = 'CLOSED',
  /** Hidden from the hiring tab; applications are kept. */
  ARCHIVED = 'ARCHIVED',
}

export enum APPLICATION_STAGE {
  APPLIED = 'APPLIED',
  SHORTLISTED = 'SHORTLISTED',
  TASK = 'TASK',
  /** The candidate sent their task back; it waits for the team to review. */
  TASK_REVIEW = 'TASK_REVIEW',
  INTERVIEW = 'INTERVIEW',
  /** Interviewed; waits for the team to decide on an offer. */
  FINAL_REVIEW = 'FINAL_REVIEW',
  OFFER = 'OFFER',
  HIRED = 'HIRED',
  REJECTED = 'REJECTED',
}

/** How often a hiring lead gets the digest of the openings they lead. */
export enum HIRING_DIGEST_FREQUENCY {
  DAILY = 'DAILY',
  EVERY_2_DAYS = 'EVERY_2_DAYS',
  EVERY_3_DAYS = 'EVERY_3_DAYS',
  /** Mondays. */
  WEEKLY = 'WEEKLY',
  /** The 1st of each month. */
  MONTHLY = 'MONTHLY',
  OFF = 'OFF',
}

export enum FORM_FIELD_TYPE {
  SHORT_TEXT = 'SHORT_TEXT',
  LONG_TEXT = 'LONG_TEXT',
  EMAIL = 'EMAIL',
  PHONE = 'PHONE',
  URL = 'URL',
  NUMBER = 'NUMBER',
  DATE = 'DATE',
  SELECT = 'SELECT',
  MULTI_SELECT = 'MULTI_SELECT',
  CHECKBOX = 'CHECKBOX',
  FILE = 'FILE',
}

/**
 * One question on an application form. Every form also asks for the
 * candidate's name and email, which are stored on the application itself and
 * are not part of `fields`.
 */
export interface FormField {
  /** Stable key for the answer, unique within the form. */
  id: string;
  label: string;
  type: FORM_FIELD_TYPE;
  required?: boolean;
  placeholder?: Nullable<string>;
  helpText?: Nullable<string>;
  /** Choices for SELECT and MULTI_SELECT. */
  options?: string[];
}

/** A file a candidate uploaded, stored privately. */
export interface ApplicationFile {
  key: string;
  name: string;
  type: string;
  size: number;
}

export type ApplicationAnswer =
  | string
  | number
  | boolean
  | string[]
  | ApplicationFile;

/** Whose turn it is in Final review, see lib/hiring/finalReview. */
export type FinalStep = 'HR' | 'CEO' | 'HOLD';

export interface ApplicationEvent {
  type:
    | 'SUBMITTED'
    | 'STAGE_CHANGED'
    | 'FINAL_STEP'
    | 'NOTE'
    | 'EMAIL'
    | 'TASK_SUBMITTED'
    | 'TASK_EXTENDED'
    | 'SCORECARD'
    | 'ONBOARDED'
    | 'TASK_OPENED'
    | 'TAGS';
  at: string;
  byUserId?: Nullable<string>;
  /**
   * True when Claude decided this from its own review, working for
   * `byUserId`. What a person did or told Claude to do is theirs.
   */
  byClaude?: Nullable<boolean>;
  from?: Nullable<APPLICATION_STAGE>;
  to?: Nullable<APPLICATION_STAGE>;
  /** FINAL_STEP only: the section of Final review they moved to. */
  finalStep?: Nullable<FinalStep>;
  /** The note, or the subject of an email. */
  text?: Nullable<string>;
  /** EMAIL only: the HiringEmail record and the template it came from. */
  emailId?: Nullable<string>;
  templateId?: Nullable<string>;
}

/** One change to a job opening, for its history. */
export interface OpeningEvent {
  type: 'CREATED' | 'EDITED' | 'STATUS' | 'LEAD';
  at: string;
  byUserId: string;
  /** As on ApplicationEvent. */
  byClaude?: Nullable<boolean>;
  /** STATUS: the statuses. LEAD: the user ids, null for nobody. */
  from?: Nullable<string>;
  to?: Nullable<string>;
  /** EDITED: what changed, e.g. "title and form". */
  text?: Nullable<string>;
}

/**
 * Where an email to a candidate got to. Resend reports the later states
 * through its webhook, when one is set up.
 */
export enum HIRING_EMAIL_STATUS {
  SENT = 'SENT',
  DELAYED = 'DELAYED',
  DELIVERED = 'DELIVERED',
  OPENED = 'OPENED',
  CLICKED = 'CLICKED',
  BOUNCED = 'BOUNCED',
  COMPLAINED = 'COMPLAINED',
  FAILED = 'FAILED',
}

/** The latest email to a candidate, kept on the application for the board. */
export interface ApplicationLastEmail {
  id: string;
  subject: string;
  status: HIRING_EMAIL_STATUS;
  at: string;
  templateId?: Nullable<string>;
}

/**
 * Marks that keep a candidate in the talent pool after their opening: the
 * screening tiers (top pick, sounds genuine, maybe) and "keep on file" for
 * people rejected this time but worth asking again. See lib/hiring/pool.
 */
export type ApplicationTag = 'TOP' | 'GENUINE' | 'MAYBE' | 'KEEP' | 'HIRED';

/** One requirement rated on a scorecard, 1 (weak) to 4 (strong). */
export interface ScorecardRating {
  requirement: string;
  rating: number;
}

/** An interviewer's verdict after a call. */
export type ScorecardVerdict = 'STRONG_YES' | 'YES' | 'NO' | 'STRONG_NO';

/**
 * What an interviewer thought after a call, saved on the applicant. One per
 * interviewer per booking; saving again replaces it.
 */
export interface Scorecard {
  id: string;
  byUserId: string;
  /** The Meet booking the call was, when it came from one. */
  bookingId?: Nullable<string>;
  /** The opening's screening requirements, each rated. */
  ratings: ScorecardRating[];
  verdict: ScorecardVerdict;
  notes?: Nullable<string>;
  at: string;
}

/** One thing a candidate makes for the task. */
export interface TaskDeliverable {
  title: string;
  body: string;
}

/**
 * The take-home task for an opening. Each candidate gets it on a private page,
 * /task/<token>, sent with the {{taskLink}} email placeholder. The hiring team
 * edits it in the opening editor or through Claude; only the designed intro
 * before it lives in code (lib/hiring/taskPages).
 */
export interface JobTask {
  /** The designed intro the page opens with, a key of TASK_PAGES. */
  page?: Nullable<string>;
  /** The brief. Blank lines separate paragraphs. */
  brief: string;
  /** How long it should take, e.g. "About 3 to 4 hours". */
  effort?: Nullable<string>;
  /**
   * Days after the task email that it is due. Candidates can send again until
   * then; without it they send once.
   */
  dueDays?: Nullable<number>;
  deliverables: TaskDeliverable[];
  /** A last line under the deliverables. */
  closing?: Nullable<string>;
  /** The submission form. The link already says who the candidate is. */
  fields: FormField[];
}

/**
 * Task follow-ups the portal sends by itself each morning, from the hiring
 * lead (or whoever made the opening). Each one goes once per candidate.
 */
export interface JobFollowUps {
  /**
   * Days after the task email with no open of the email or the task page
   * before a "did you see it?" check-in. Null or 0 sends none.
   */
  nudgeUnopenedDays?: Nullable<number>;
  /** A reminder on the day before the task is due. */
  remindBeforeDue?: Nullable<boolean>;
  /**
   * Days after the due date before people who sent nothing are moved to
   * Rejected with the "task not sent" email. Null or 0 never does.
   */
  rejectNoShowDays?: Nullable<number>;
}

/** Which follow-ups an applicant already got, and when. */
export interface ApplicationFollowUps {
  nudgedAt?: Nullable<string>;
  remindedAt?: Nullable<string>;
  rejectedAt?: Nullable<string>;
}

/** What a candidate sent back from their task page. */
export interface TaskSubmission {
  answers: Record<string, ApplicationAnswer>;
  submittedAt: string;
}

export type JobOpening = Loose<
  BaseModel & {
    companyId: string;
    title: string;
    /** Public path segment: /apply/<slug>. Unique across every company. */
    slug: string;
    department?: Nullable<string>;
    location?: Nullable<string>;
    employmentType?: Nullable<string>;
    /** A short summary, shown at the top of the apply page. */
    description?: Nullable<string>;
    /** The rest of the job post, shown further down the apply page. */
    details?: Nullable<string>;
    /**
     * A designed apply page instead of the standard one, a key of
     * APPLY_PAGES (lib/hiring/applyPages). Its words still come from the
     * summary, details and form above.
     */
    applyPage?: Nullable<string>;
    /** A YouTube link, played as the showcase film on a designed apply page. */
    showcaseVideo?: Nullable<string>;
    /** The hiring team's own notes. Candidates never see them. */
    notes?: Nullable<string>;
    /**
     * What a candidate must show to get past screening: must-haves,
     * deal-breakers, what a strong application looks like. Written by HR or
     * by Claude, and read by Claude whenever it screens applicants.
     * Candidates never see it.
     */
    screening?: Nullable<string>;
    status: JOB_OPENING_STATUS;
    fields: FormField[];
    task?: Nullable<JobTask>;
    /** The person candidates work with, a member of the company. */
    hiringLeadId?: Nullable<string>;
    /** The project a hire joins; onboarding adds them to it. */
    projectId?: Nullable<string>;
    /**
     * Whether candidate emails take replies at the hiring lead's address
     * (the default). Off sends them to the HR inbox instead. Each send can
     * still choose otherwise.
     */
    replyToLead?: Nullable<boolean>;
    /** Emails the portal sends on its own about the task, see JobFollowUps. */
    followUps?: Nullable<JobFollowUps>;
    createdById: string;
    /** Who changed what, oldest first. Openings from before this have none. */
    history?: Nullable<OpeningEvent[]>;
    publishedAt?: Nullable<DateValue>;
    closedAt?: Nullable<DateValue>;
  }
>;

export type JobApplication = Loose<
  BaseModel & {
    companyId: string;
    openingId: string;
    name: string;
    /** Lower-cased, one application per email per opening. */
    email: string;
    answers: Record<string, ApplicationAnswer>;
    stage: APPLICATION_STAGE;
    /** Their section of Final review; empty means the first. */
    finalStep?: Nullable<FinalStep>;
    /** When they were moved to `finalStep`. */
    finalStepAt?: Nullable<string>;
    /** HR's private notes. */
    notes?: Nullable<string>;
    history: ApplicationEvent[];
    submittedAt: DateValue;
    lastEmail?: Nullable<ApplicationLastEmail>;
    /** Opens /task/<taskToken> without signing in. Made on first use. */
    taskToken?: Nullable<string>;
    /** When the task link was first emailed; the due date counts from here. */
    taskSentAt?: Nullable<string>;
    /**
     * A due date set for this candidate alone, replacing the one counted
     * from the opening's dueDays. Set when the team gives them more time.
     */
    taskDueOverride?: Nullable<string>;
    taskSubmission?: Nullable<TaskSubmission>;
    /** How often they opened their task page, and when first and last. */
    taskOpens?: Nullable<TaskOpens>;
    /**
     * Where they found the opening, from the apply link's `?ref=` (e.g.
     * `linkedin`), or how they got here (`import`, `pool`).
     */
    source?: Nullable<string>;
    /** Talent pool marks, see ApplicationTag. */
    tags?: ApplicationTag[];
    scorecards?: Scorecard[];
    /** Their onboarding (see models/onboarding), once it has started. */
    onboardingId?: Nullable<string>;
    /** The application they were added from, out of the talent pool. */
    pooledFromId?: Nullable<string>;
    /** Automatic task follow-ups already sent to them. */
    followUps?: Nullable<ApplicationFollowUps>;
  }
>;

/** Visits to a candidate's /task/<token> page, counted once per browser tab. */
export interface TaskOpens {
  count: number;
  firstAt: string;
  lastAt: string;
}

/** A reusable email a company writes for its candidates. */
export type HiringEmailTemplate = Loose<
  BaseModel & {
    companyId: string;
    name: string;
    subject: string;
    /** Plain text with {{placeholders}}, see lib/hiring/emailTemplates. */
    body: string;
    /** Stage to suggest moving candidates to after sending. */
    moveTo?: Nullable<APPLICATION_STAGE>;
    createdById: string;
    updatedById?: Nullable<string>;
  }
>;

/** One email sent to one candidate. */
export type HiringEmail = Loose<
  BaseModel & {
    companyId: string;
    openingId: string;
    applicationId: string;
    /** Shared by every email sent in one go; also stops a double send. */
    sendId: string;
    to: string;
    from: string;
    replyTo?: Nullable<string>;
    subject: string;
    /** The text as sent, with placeholders filled in. */
    text: string;
    templateId?: Nullable<string>;
    status: HIRING_EMAIL_STATUS;
    /** Resend's id for the email, used to match webhook events. */
    resendId?: Nullable<string>;
    error?: Nullable<string>;
    sentById: string;
    /** True when Claude decided to send it, see ApplicationEvent. */
    byClaude?: Nullable<boolean>;
    sentAt: DateValue;
    events?: Array<{ type: string; at: string }>;
  }
>;

/**
 * A Claude skill the company's hiring leads install on their own Claude, from
 * the Skills section of the Hiring tab. See lib/hiring/skills.
 */
export type HiringSkill = Loose<
  BaseModel & {
    companyId: string;
    /** From the SKILL.md frontmatter; unique within the company. */
    name: string;
    description: string;
    /** The whole SKILL.md, frontmatter included. */
    body: string;
    /** How to get the most out of it, one tip per line. */
    tips?: Nullable<string>;
    createdById: string;
    updatedById?: Nullable<string>;
  }
>;

export const jobOpeningSchemas = createCrudSchemas<JobOpening>();
export const jobApplicationSchemas = createCrudSchemas<JobApplication>();
export const hiringEmailTemplateSchemas =
  createCrudSchemas<HiringEmailTemplate>();
export const hiringEmailSchemas = createCrudSchemas<HiringEmail>();
export const hiringSkillSchemas = createCrudSchemas<HiringSkill>();
