import type { BrandKit } from '../lib/brandKit';
import {
  type BaseModel,
  createCrudSchemas,
  type DateValue,
  type JsonObject,
  type Loose,
  type Nullable,
} from './shared/base';

/*
 * Multi-company workspace: Company → Projects → Tasks.
 *
 * References between these collections (companyId, userId, …) are stored as
 * plain strings, so none of them are registered as ObjectId fields.
 */

export enum COMPANY_STATUS {
  ACTIVE = 'ACTIVE',
  ARCHIVED = 'ARCHIVED',
}

export enum MEMBER_STATUS {
  ACTIVE = 'ACTIVE',
  REMOVED = 'REMOVED',
}

export enum PROJECT_STATUS {
  PLANNING = 'PLANNING',
  ACTIVE = 'ACTIVE',
  ON_HOLD = 'ON_HOLD',
  COMPLETED = 'COMPLETED',
  ARCHIVED = 'ARCHIVED',
}

/** How much work a project takes to keep going. */
export enum PROJECT_EFFORT {
  LOW = 'LOW',
  MEDIUM = 'MEDIUM',
  HIGH = 'HIGH',
}

export enum TASK_STATUS {
  TODO = 'TODO',
  IN_PROGRESS = 'IN_PROGRESS',
  IN_REVIEW = 'IN_REVIEW',
  DONE = 'DONE',
  /** Decided not to do it. */
  IGNORED = 'IGNORED',
  /** Put away; no longer counts anywhere. */
  ARCHIVED = 'ARCHIVED',
}

/** Statuses that still need someone to act. */
export const OPEN_TASK_STATUSES = [
  TASK_STATUS.TODO,
  TASK_STATUS.IN_PROGRESS,
  TASK_STATUS.IN_REVIEW,
];

/** `fortnight`: every other week, from the week the goal was set. */
export type GoalPeriod = 'day' | 'week' | 'fortnight' | 'month' | 'quarter';

/**
 * A day a monthly or quarterly goal makes its tasks on: a date of the
 * month ("the 21st"), or an nth weekday ("the 3rd Friday", nth 5 for the
 * last). In a quarterly goal, `month` picks the month of the quarter.
 */
export type GoalSlot = {
  /** Quarterly goals: 1 to 3, the month of the quarter (1 when left out). */
  month?: number;
  /** 1 to 31; past the end of a short month it is that month's last day. */
  date?: number;
  /** 1 to 4, or 5 for the last such weekday of the month. */
  nth?: number;
  /** With nth: 0 (Sunday) to 6. */
  weekday?: number;
};

/**
 * - `scheduled`: a target every day, week or month ("2 releases a week").
 *   It makes its own dated tasks, and each period is met or missed.
 * - `target`: one number to reach ("100 subscribers"). Progress adds up
 *   from when it was set; reaching it makes it an achievement.
 */
export type GoalKind = 'scheduled' | 'target';

/**
 * A goal of a project. Progress is the done tasks linked to it (plus any
 * added by hand): in the current period for a scheduled goal, or all
 * together since it was set for a target goal.
 * `parts` splits a scheduled target, e.g. 9 shorts as 3 + 3 + 3 across
 * channels.
 */
export type ProjectGoal = {
  id: string;
  title: string;
  /** Scheduled when left out (goals from before there were kinds). */
  kind?: GoalKind;
  /** Per period for a scheduled goal; the number to reach for a target. */
  target: number;
  period: GoalPeriod;
  /** The day the goal was set, YYYY-MM-DD; earlier work does not count. */
  since?: string;
  parts?: { id: string; label: string; target: number }[];
  /**
   * Scheduled goals: the weekdays (0 Sunday to 6) its tasks are for, in a
   * weekly or fortnightly goal, e.g. [5] for "for Fri". Empty: one batch
   * on the first Monday, due by the period's last Sunday.
   */
  days?: number[];
  /** Scheduled monthly goals with no slots: the day of the month, 1 to 28. */
  monthDay?: number | null;
  /**
   * Scheduled monthly and quarterly goals: the days its tasks are for, the
   * target spread over them. Empty: one batch at the start of the period.
   */
  slots?: GoalSlot[];
  /** Scheduled goals make their tasks unless this is false. */
  makeTasks?: boolean;
  /** Who it is for; empty for the whole project team. */
  assigneeIds?: string[];
  /** Target goals: when the target was first reached. */
  achievedAt?: string | null;
  /** Target goals: the one it raised the bar on, e.g. 100 before 1000. */
  previousId?: string | null;
  /** The plan it was set up in, if any; its tasks link to that plan. */
  planId?: string | null;
  /** An image to look at for inspiration (a hosted URL), shown on its card. */
  image?: string | null;
};

export enum TASK_SIZE {
  MAJOR = 'MAJOR',
  MINOR = 'MINOR',
}

export type Company = Loose<
  BaseModel & {
    name: string;
    slug: string;
    description?: Nullable<string>;
    logo?: Nullable<string>;
    /** A wide image for the top of its bar and its CORE project's page. */
    banner?: Nullable<string>;
    color?: Nullable<string>;
    /** Logos, colors, fonts, guide and other brand files. */
    brandKit?: Nullable<BrandKit>;
    status: COMPANY_STATUS;
    /**
     * Someone's PERSONAL: a private company for their own work, with them
     * as its only member (lib/workspace/personalSpace).
     */
    isPersonal?: boolean;
    /** A PERSONAL's owner. */
    ownerId?: Nullable<string>;
    createdById: string;
  }
>;

/** A named set of permissions inside one company (Owner, Manager, …). */
export type CompanyRole = Loose<
  BaseModel & {
    companyId: string;
    key: string;
    name: string;
    description?: Nullable<string>;
    permissions: string[];
    /** Seeded with the company; can be edited but not deleted. */
    isSystem?: boolean;
  }
>;

export type CompanyMember = Loose<
  BaseModel & {
    companyId: string;
    userId: string;
    roleKeys: string[];
    title?: Nullable<string>;
    status: MEMBER_STATUS;
    joinedAt?: DateValue;
  }
>;

export type Project = Loose<
  BaseModel & {
    companyId: string;
    name: string;
    slug: string;
    description?: Nullable<string>;
    status: PROJECT_STATUS;
    color?: Nullable<string>;
    icon?: Nullable<string>;
    logo?: Nullable<string>;
    /** Short names it goes by, e.g. AMZ (see lib/worklogs/aliases). */
    aliases?: string[];
    brandKit?: Nullable<BrandKit>;
    /** The wide image atop its page: uploaded, or one of the brand kit's. */
    headerImage?: Nullable<string>;
    goals?: ProjectGoal[];
    effort?: Nullable<PROJECT_EFFORT>;
    /** The project this one belongs under, in the same company. */
    parentId?: Nullable<string>;
    /** The company's CORE project, made with the company. One per company. */
    isCore?: boolean;
    /** The project of someone's PERSONAL (it is that company's CORE). */
    isPersonal?: boolean;
    leadIds: string[];
    memberIds: string[];
    createdById: string;
  }
>;

export enum PROJECT_REQUEST_STATUS {
  PENDING = 'PENDING',
  APPROVED = 'APPROVED',
  DECLINED = 'DECLINED',
  /** The person who asked took it back. */
  WITHDRAWN = 'WITHDRAWN',
}

/**
 * A project someone asked for but may not create themselves. Approving it
 * creates the project, with the person who asked as its lead.
 */
export type ProjectRequest = Loose<
  BaseModel & {
    companyId: string;
    name: string;
    description?: Nullable<string>;
    color?: Nullable<string>;
    effort?: Nullable<PROJECT_EFFORT>;
    /** The project it would sit under. */
    parentId?: Nullable<string>;
    /** Why it is needed, for whoever approves it. */
    note?: Nullable<string>;
    status: PROJECT_REQUEST_STATUS;
    requestedById: string;
    reviewedById?: Nullable<string>;
    reviewedAt?: Nullable<DateValue>;
    /** Shown to the person who asked, e.g. why it was declined. */
    reviewNote?: Nullable<string>;
    /** The project made when it was approved. */
    projectId?: Nullable<string>;
  }
>;

/**
 * A task is the one thing a person plans and finishes; what happens on it is
 * logged as work points under it (see WorkPoint). A task usually sits in a
 * project. One written on someone's day sheet can also be company work on
 * no project (`projectId` empty), personal (in the owner's PERSONAL), or
 * not placed yet (both empty). Company work is seen by the company as
 * usual; personal and unplaced tasks only by their owner.
 */
export type Task = Loose<
  BaseModel & {
    /** Empty while not placed yet. */
    companyId: string;
    /** Empty for company work on no project, personal or unplaced tasks. */
    projectId: string;
    title: string;
    description?: Nullable<string>;
    size: TASK_SIZE;
    status: TASK_STATUS;
    /** Everyone on the task; each gets its points when it is done. */
    assigneeIds: string[];
    dueDate?: Nullable<string>;
    /**
     * The day the task is scheduled for, YYYY-MM-DD. Goals count it in that
     * day's period even when it is done early; its points still go to the
     * day it was done.
     */
    forDate?: Nullable<string>;
    completedAt?: Nullable<DateValue>;
    /**
     * When it was last closed (done, failed or archived); null while open.
     * A closed task is locked (lib/daywork/server isLocked).
     */
    closedAt?: Nullable<string>;
    /**
     * Who closed it: `person`, or the bot that did (`claude`, `meet`, ...).
     * A bot may open again only a task a bot closed, within a day.
     */
    closedBy?: Nullable<string>;
    /**
     * Who finished it; their work moves its goal. Older tasks have none,
     * and their assignees count instead.
     */
    completedByIds?: string[];
    /** The project goal this task counts towards. */
    goalId?: Nullable<string>;
    goalPartId?: Nullable<string>;
    /** Set when a schedule created the task. */
    scheduleId?: Nullable<string>;
    /**
     * The meeting this task is for (lib/meet/meetingTasks): one per person
     * per confirmed meeting, ticked done once it has happened.
     */
    meetBookingId?: Nullable<string>;
    /**
     * The Monday payments this task is for (lib/payments/followUps):
     * `<companyId>:<YYYY-MM-DD>`, one task per company per Monday.
     */
    paymentsDay?: Nullable<string>;
    /**
     * The month this task closes in the Budget (lib/budget/months):
     * `<companyId>:<YYYY-MM>`, one task per company per month.
     */
    budgetMonth?: Nullable<string>;
    /** Set when the task was made from a step of a plan. */
    planId?: Nullable<string>;
    /** The worklog line this task was made from; it follows that line. */
    fromLine?: Nullable<string>;
    /** Its goal was set by hand or already looked for; not picked again. */
    goalChecked?: boolean;
    /**
     * The task this one follows on from, in the same project: a chain of
     * steps, each made from the one before.
     */
    followsId?: Nullable<string>;
    createdById: string;
    /** Who wrote it on their day; they can always see and change it. */
    ownerId?: Nullable<string>;
    /** `person`, or the bot that made it for them (e.g. `claude`). */
    madeBy?: Nullable<string>;
    /** When it was first under way. */
    startedAt?: Nullable<DateValue>;
    /**
     * Where its place came from: `auto` guessed from its words, `user`
     * picked by a person, `personal` kept to its owner on purpose.
     */
    placedBy?: Nullable<'auto' | 'user' | 'personal'>;
    /** Its place on its owner's day sheet; earlier first. */
    order?: Nullable<number>;
    /**
     * Blocked or waiting on someone, or paused (started, then put back to
     * do), from its latest work point.
     */
    flag?: Nullable<'blocked' | 'waiting' | 'paused'>;
    /** Copied from a worklog line by the tasks-first migration. */
    migratedFrom?: Nullable<{ worklogId: string; key: string }>;
    /** Archived as a copy of this task (lib/daywork/duplicates). */
    mergedInto?: Nullable<string>;
    /**
     * Its goal's day passed with it unfinished, and someone moved it to
     * another day or merged it into a later task (lib/workspace/goalCarry).
     * It is IGNORED and stays on `day` as the goal's failed day.
     */
    goalMissed?: Nullable<{
      day: string;
      at: string;
      byId: string;
      /** The new task it carried on as. */
      movedTo?: Nullable<string>;
      /** The later task its words and notes went into. */
      mergedInto?: Nullable<string>;
    }>;
    /** The goal day this task was moved on from, when it was postponed. */
    carriedFrom?: Nullable<string>;
    /**
     * The day it was marked failed (YYYY-MM-DD). A failed task is IGNORED,
     * so it never moves on to a later day; it stays on its own day (and the
     * day it was marked) as failed. A goal task also misses its goal's day.
     */
    failedOn?: Nullable<string>;
  }
>;

export type WorkPointStatus =
  | 'doing'
  | 'paused'
  | 'done'
  | 'not_done'
  | 'failed'
  | 'blocked'
  | 'waiting';

/**
 * One entry logged about a task: something a person wrote under it, a
 * status it moved to, or a bot's update. A task's points are its history.
 */
export type WorkPoint = Loose<
  BaseModel & {
    taskId: string;
    /** Whose work it is. */
    userId: string;
    /** The day it was logged, YYYY-MM-DD, in the person's timezone. */
    date: string;
    text: string;
    /** The status it moved its task to, if any. */
    status?: Nullable<WorkPointStatus>;
    /** `person`, `claude`, or another bot's name. */
    by: string;
    /** When it happened (ISO). */
    at: string;
    /** Only its writer sees it. */
    isPrivate?: boolean;
    migratedFrom?: Nullable<{ worklogId: string; key: string }>;
  }
>;

/** A day a person marked as a rest day: nothing to log on it. */
export type RestDay = Loose<
  BaseModel & {
    userId: string;
    /** YYYY-MM-DD, in the person's timezone. */
    date: string;
  }
>;

/** How a person ordered a day's tasks in the worklog's Plan mode. */
export type DayPlan = Loose<
  BaseModel & {
    userId: string;
    /** YYYY-MM-DD, the day the order is for. */
    date: string;
    /** Task ids, top to bottom. Tasks no longer on the day are skipped. */
    taskIds: string[];
  }
>;

export type ScheduleEvery = 'day' | 'week' | 'fortnight' | 'month' | 'quarter';

/** Creates the same task(s) on a repeating schedule. */
export type TaskSchedule = Loose<
  BaseModel & {
    companyId: string;
    projectId: string;
    title: string;
    /**
     * What its tasks are called, when not its title: a goal's tasks read
     * "Project - goal per day". The title stays the goal's words, which
     * work lines are matched against.
     */
    taskTitle?: Nullable<string>;
    description?: Nullable<string>;
    size: TASK_SIZE;
    assigneeIds: string[];
    goalId?: Nullable<string>;
    goalPartId?: Nullable<string>;
    every: ScheduleEvery;
    /** For weekly schedules: 0 (Sunday) to 6. */
    weekdays?: number[];
    /** For monthly schedules: 1 to 28. */
    monthDay?: Nullable<number>;
    /** For monthly and quarterly schedules: the days it runs on. */
    slots?: GoalSlot[];
    /** For fortnightly schedules: the Monday of a week it runs in. */
    anchor?: Nullable<string>;
    /** How many tasks each run creates (e.g. 3 shorts). */
    count: number;
    /** Days after the run date that each task is due; empty for none. */
    dueInDays?: Nullable<number>;
    active: boolean;
    /** Next run date, YYYY-MM-DD. */
    nextRunOn: string;
    lastRunOn?: Nullable<string>;
    /** The plan it was set up in; its tasks are linked to that plan. */
    planId?: Nullable<string>;
    /**
     * Run by its goal: the goal sets its days, count and people. Every
     * schedule is one now; older ones were moved into goals.
     */
    fromGoal?: boolean;
    /** When an older schedule was moved into a goal. */
    migratedAt?: Nullable<string>;
    createdById: string;
  }
>;

/** One reading of a project's results, e.g. subscribers on a date. */
export type ProjectResult = Loose<
  BaseModel & {
    companyId: string;
    projectId: string;
    /** earnings, subscribers, views, followers, streams or a custom name. */
    metric: string;
    value: number;
    /** YYYY-MM-DD */
    date: string;
    note?: Nullable<string>;
    createdById: string;
  }
>;

export enum PLAN_STATUS {
  /** Just an idea, nothing decided yet. */
  IDEA = 'IDEA',
  /** Decided; the steps are being done. */
  ACTIVE = 'ACTIVE',
  DONE = 'DONE',
  DROPPED = 'DROPPED',
}

/**
 * One step of a plan: what, for which project (optional), by whom and by
 * when. A step is plain text, a task (made from the step, or an existing
 * task linked with "/"), or a goal of a project. A task step follows the
 * task's status; a goal step is done when the goal is met.
 */
/**
 * Who can open a project page or a plan. Left out (or not restricted), it
 * follows the project or company: everyone who can open those can open it.
 * Restricted, only the people in `userIds` (and its creator or owner) can.
 * A page's restriction also applies to every page inside it.
 */
export type ItemSharing = {
  restricted: boolean;
  userIds: string[];
  updatedById?: Nullable<string>;
  updatedAt?: Nullable<string>;
};

/** What a plan step is: a line of text, a to-do, a task or a goal. */
/** A step: plain text, a task (to tick off, or made into a project task) or a goal. */
export type PlanStepKind = 'info' | 'task' | 'goal';

export type PlanStep = {
  id: string;
  /** Left out on steps from before kinds: a to-do, or what it links to. */
  kind?: PlanStepKind;
  text: string;
  notes?: Nullable<string>;
  projectId?: Nullable<string>;
  assigneeIds: string[];
  /** YYYY-MM-DD */
  dueOn?: Nullable<string>;
  done?: boolean;
  taskId?: Nullable<string>;
  /** A goal of the step's project (projectId). */
  goalId?: Nullable<string>;
};

/**
 * A plan in a company: mostly ideas at first. A grand plan has no project;
 * its steps can name any of the company's projects. A project plan is
 * linked to one project (projectId), and its steps stay inside that
 * project and its sub-projects.
 */
export type Plan = Loose<
  BaseModel & {
    companyId: string;
    /** The project it is linked to; empty for a grand plan. */
    projectId?: Nullable<string>;
    title: string;
    notes?: Nullable<string>;
    status: PLAN_STATUS;
    /** YYYY-MM-DD */
    startOn?: Nullable<string>;
    /** YYYY-MM-DD: when it should be done by. */
    endOn?: Nullable<string>;
    ownerId: string;
    memberIds: string[];
    steps: PlanStep[];
    createdById: string;
    /** Who can open it; see ItemSharing. */
    sharing?: Nullable<ItemSharing>;
  }
>;

export enum PROJECT_PAGE_KIND {
  /** The project's one objective: why it exists and what done looks like. */
  OBJECTIVE = 'OBJECTIVE',
  /**
   * One of the project's pages. Stored as IDEA from when pages were called
   * ideas.
   */
  IDEA = 'IDEA',
}

/**
 * A rich-text page of a project (its objective or one of its pages). `content`
 * is the editor's document (Tiptap JSON). Pages nest: `parentId` is the page
 * it sits inside, or empty at the top.
 */
export type ProjectPage = Loose<
  BaseModel & {
    companyId: string;
    projectId: string;
    kind: PROJECT_PAGE_KIND;
    title: string;
    emoji?: Nullable<string>;
    content?: Nullable<JsonObject>;
    parentId?: Nullable<string>;
    createdById: string;
    updatedById?: Nullable<string>;
    /** Who can open it and the pages inside it; see ItemSharing. */
    sharing?: Nullable<ItemSharing>;
  }
>;

/**
 * Goal progress added by hand, for work no task tracks (followers gained,
 * reels posted elsewhere): one row per goal (or part) and period.
 */
export type GoalTally = Loose<
  BaseModel & {
    companyId: string;
    projectId: string;
    goalId: string;
    goalPartId?: Nullable<string>;
    /** First day of the period it counts in, YYYY-MM-DD. */
    from: string;
    amount: number;
    updatedById: string;
  }
>;

export const companySchemas = createCrudSchemas<Company>();
export const companyRoleSchemas = createCrudSchemas<CompanyRole>();
export const companyMemberSchemas = createCrudSchemas<CompanyMember>();
export const projectSchemas = createCrudSchemas<Project>();
export const projectRequestSchemas = createCrudSchemas<ProjectRequest>();
export const taskSchemas = createCrudSchemas<Task>();
export const taskScheduleSchemas = createCrudSchemas<TaskSchedule>();
export const projectResultSchemas = createCrudSchemas<ProjectResult>();
export const planSchemas = createCrudSchemas<Plan>();
export const projectPageSchemas = createCrudSchemas<ProjectPage>();
export const goalTallySchemas = createCrudSchemas<GoalTally>();
