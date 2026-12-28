import {
  type BaseModel,
  type JsonObject,
  type Loose,
  type Nullable,
} from './shared/base';

/*
 * Onboarding: what happens to someone after the hiring team marks them Hired.
 * Their application stays in Hiring (tagged Hired in the talent pool); a
 * separate Onboarding record follows them from the first email to the day
 * they are fully hired, or the day their trial ends.
 *
 *   DETAILS     they fill in the details form; it makes their portal account
 *   AGREEMENTS  they sign the documents picked for them (by default the
 *               Trial Policy and the NDA), and the company countersigns
 *   TRIAL       they have portal and Claude access and are on trial
 *   OFFER       the trial passed; they sign the offer letter and work terms
 *   HIRED       all signed: a full member
 *   ENDED       the trial did not pass, or onboarding was stopped: no access
 */

export enum ONBOARDING_STEP {
  DETAILS = 'DETAILS',
  AGREEMENTS = 'AGREEMENTS',
  TRIAL = 'TRIAL',
  OFFER = 'OFFER',
  HIRED = 'HIRED',
  ENDED = 'ENDED',
}

export enum HIRE_TYPE {
  INTERN = 'INTERN',
  FULL_TIME = 'FULL_TIME',
}

/**
 * The documents a hire signs. Each company can reword them, and add its own
 * (CUSTOM, one OnboardingTemplate each) to send before portal access.
 */
export enum ONBOARDING_DOC_KIND {
  TRIAL_POLICY = 'TRIAL_POLICY',
  NDA = 'NDA',
  OFFER_LETTER = 'OFFER_LETTER',
  WORK_AGREEMENT = 'WORK_AGREEMENT',
  CUSTOM = 'CUSTOM',
}

/** What the hire tells us on their details form. */
export interface HireDetails {
  legalName: string;
  preferredName?: Nullable<string>;
  /** The Google account they will sign in with. */
  signInEmail: string;
  phone: string;
  dateOfBirth?: Nullable<string>;
  address?: Nullable<string>;
  city?: Nullable<string>;
  country?: Nullable<string>;
  timezone: string;
  linkedin?: Nullable<string>;
  portfolio?: Nullable<string>;
  emergencyName?: Nullable<string>;
  emergencyPhone?: Nullable<string>;
  submittedAt: string;
}

/**
 * What the hiring lead fills in before the agreements go out. The documents
 * are written from these, so the hire sees their own numbers and dates.
 */
export interface OnboardingTerms {
  /** The company's name as it should read in the agreements. */
  companyName: string;
  role: string;
  hireType: HIRE_TYPE;
  /** The usual monthly pay; the trial payment is worked out from it. */
  monthlyPay: number;
  currency: string;
  /** The first trial day (YYYY-MM-DD), or the day access opens if later. */
  startDate: string;
  /** The project they join first. */
  projectId?: Nullable<string>;
  location?: Nullable<string>;
  /** Their hiring manager, named in the agreements as their contact. */
  leadId?: Nullable<string>;
  /** Someone who works next to them day to day; can decide the trial too. */
  buddyId?: Nullable<string>;
}

/** What the lead fills in when the trial passes. */
export interface OfferTerms {
  role: string;
  hireType: HIRE_TYPE;
  monthlyPay: number;
  currency: string;
  /** Their first day as a confirmed member (YYYY-MM-DD). */
  joiningDate: string;
  /** Days of notice either side gives to end the work. */
  noticeDays: number;
  /** Anything else for the offer letter. */
  note?: Nullable<string>;
  /**
   * The joining date is inside the trial (set to the 1st of a month, say,
   * for a clean pay cycle). Monthly pay runs from it, and what it pays for
   * the trial's working days from that date on is taken off the trial pay.
   */
  trialDaysInPay?: Nullable<boolean>;
  /**
   * The joining date is after the trial and they keep working in between:
   * the last day (YYYY-MM-DD) paid at the trial's daily rate, on top of the
   * trial pay.
   */
  trialPayThrough?: Nullable<string>;
  /** The day the trial pay is paid (YYYY-MM-DD), named in the offer letter. */
  trialPayOn?: Nullable<string>;
}

/** How someone signed a document. */
export interface DocumentSignature {
  /** The full name they typed. */
  name: string;
  at: string;
  ip?: Nullable<string>;
  userAgent?: Nullable<string>;
  /**
   * Who recorded the signature. `portal` is the built-in click-to-sign; an
   * in-house e-signature service can sit behind the same record later.
   */
  provider: string;
}

/** One document sent to a hire, frozen as it was sent. */
export interface OnboardingDocument {
  id: string;
  kind: ONBOARDING_DOC_KIND;
  /** For a company's own document: the template it was written from. */
  templateId?: Nullable<string>;
  title: string;
  /** Markdown, with every placeholder already filled in. */
  body: string;
  /** SHA-256 of the body, so the signed text can be proven unchanged. */
  hash: string;
  sentAt: string;
  viewedAt?: Nullable<string>;
  signature?: Nullable<DocumentSignature>;
  /**
   * The company's countersignature, asked for once the hire has signed: the
   * owner or the hiring lead, by document type (lib/agreements/settings).
   */
  countersign?: Nullable<DocumentCountersign>;
}

export interface DocumentCountersign {
  userId: string;
  name: string;
  /** `owner` or `lead`: which rule picked them. */
  as: 'owner' | 'lead';
  requestedAt: string;
  signature?: Nullable<
    DocumentSignature & {
      method: 'typed' | 'drawn';
      image?: Nullable<string>;
      saved?: Nullable<boolean>;
    }
  >;
}

/** The trial payment, worked out from the monthly pay when terms are set. */
export interface TrialPay {
  days: number;
  currency: string;
  /** Paid when the trial passes. */
  full: number;
  /**
   * Half of the full amount: what the whole trial pays when it is ended.
   * An ended trial pays this for the working days worked (see
   * lib/onboarding/meta endedTrialPay).
   */
  half: number;
}

export interface TrialDecision {
  outcome: 'ACCEPTED' | 'REJECTED';
  at: string;
  byUserId: string;
  note?: Nullable<string>;
  /** Decided before the trial's last day. */
  early: boolean;
  /** What the hire is owed for the trial. */
  trialPayDue: number;
  /** Ended trials: the working days worked, which the pay is for. */
  daysWorked?: Nullable<number>;
  /** The working days in the whole trial (ended, or with days moved). */
  trialWorkingDays?: Nullable<number>;
  /**
   * Confirmed with a joining date inside the trial: the trial working days
   * before it (`paidDays`), the ones monthly pay also pays for (`movedDays`,
   * from `movedFrom`), and what monthly pay pays for those (`movedAmount`),
   * which was taken off the full trial pay to give `trialPayDue`.
   */
  paidDays?: Nullable<number>;
  movedDays?: Nullable<number>;
  movedAmount?: Nullable<number>;
  movedFrom?: Nullable<string>;
  /** The last trial working day before the joining date. */
  paidTo?: Nullable<string>;
  /**
   * Confirmed with working days after the trial paid at its daily rate:
   * how many, what they pay (inside `trialPayDue`), and the days they span.
   */
  extraDays?: Nullable<number>;
  extraAmount?: Nullable<number>;
  extraFrom?: Nullable<string>;
  extraTo?: Nullable<string>;
  /** The day the offer letter says the trial pay is paid. */
  payOn?: Nullable<string>;
}

export interface OnboardingEvent {
  at: string;
  byUserId?: Nullable<string>;
  /** Plain words, e.g. "Sent the Trial Policy and NDA". */
  text: string;
  /** The step is an email to the hire: `sent` is false when it did not go out. */
  email?: Nullable<{ sent: boolean }>;
}

export type Onboarding = Loose<
  BaseModel & {
    companyId: string;
    /** The application they were hired from, when there is one. */
    applicationId?: Nullable<string>;
    openingId?: Nullable<string>;
    name: string;
    /** Where onboarding emails go. Lower-cased. */
    email: string;
    /** Opens /join/<token> without signing in. */
    token: string;
    step: ONBOARDING_STEP;
    /** Their portal account, made when the details form comes back. */
    userId?: Nullable<string>;
    /** Whether onboarding made that account (and may close it again). */
    createdUser?: boolean;
    details?: Nullable<HireDetails>;
    terms?: Nullable<OnboardingTerms>;
    /** Send the agreements as soon as the details form comes back. */
    autoSendAgreements?: boolean;
    /**
     * The documents picked for them to sign before access (keys from
     * lib/onboarding/meta docKey). Unset: the company's defaults.
     */
    agreementDocs?: Nullable<string[]>;
    /**
     * No documents picked: their portal access opens as soon as their
     * details and the terms are in.
     */
    withoutAgreements?: boolean;
    documents: OnboardingDocument[];
    trialPay?: Nullable<TrialPay>;
    trialStartsOn?: Nullable<string>;
    trialEndsOn?: Nullable<string>;
    offer?: Nullable<OfferTerms>;
    decision?: Nullable<TrialDecision>;
    /**
     * First-trial-day emails, when each went out: `ai101At` is the Claude
     * Pro notice (by itself or in the AI 101 course email); `portal101At`
     * is the Portal 101 email older hires got before courses had their own
     * send day. See lib/courses/sends.
     */
    trialStartEmails?: Nullable<{
      portal101At?: Nullable<string>;
      ai101At?: Nullable<string>;
    }>;
    /** When the last email to the hire went out, and what it was. */
    lastEmail?: Nullable<{ at: string; subject: string }>;
    history: OnboardingEvent[];
    createdById: string;
    accessAt?: Nullable<string>;
    hiredAt?: Nullable<string>;
    endedAt?: Nullable<string>;
  }
>;

/** A company's own wording for one onboarding document. */
export type OnboardingTemplate = Loose<
  BaseModel & {
    companyId: string;
    kind: ONBOARDING_DOC_KIND;
    title: string;
    body: string;
    /**
     * Ticked for new hires unless taken off for one (the documents signed
     * before access). Unset counts as yes.
     */
    sendByDefault?: Nullable<boolean>;
    updatedById: string;
  }
>;

/* --------------------------------- courses -------------------------------- */

export interface CourseLesson {
  id: string;
  title: string;
  /** Markdown, kept in step with `content` (what Claude reads and writes). */
  body: string;
  /**
   * The lesson as a page (Tiptap JSON), written in the same editor as
   * project pages. Older lessons have only `body`.
   */
  content?: Nullable<JsonObject>;
}

export type IntroCourseKey = 'portal101' | 'ai101';

/** A short course a company writes for its people. */
export type Course = Loose<
  BaseModel & {
    companyId: string;
    title: string;
    description?: Nullable<string>;
    /**
     * An introductory course new hires get on their first trial day. Each
     * company has two, made the first time they are needed (see introKey).
     */
    isIntro?: boolean;
    /**
     * Which introductory course this is: `portal101` (how the Portal works)
     * or `ai101` (how we use Claude). Older intro courses have none and
     * count as `portal101`.
     */
    introKey?: Nullable<IntroCourseKey>;
    /**
     * Set up and fine to send to new hires. Left unset, a course counts as
     * ready once it has lessons. Onboarding leaves out a course that isn't.
     */
    ready?: Nullable<boolean>;
    lessons: CourseLesson[];
    /**
     * Working days someone has to complete it, counting the day it is sent:
     * 1 (the default) is due the day it goes out, 2 the next working day.
     */
    durationDays?: Nullable<number>;
    /**
     * Sends it by itself to everyone who reaches a day: the Nth working day
     * of their trial, or of being hired. Null is off. Left unset, an intro
     * course goes on the first working day of the trial.
     */
    autoSend?: Nullable<CourseAutoSend>;
    /**
     * The job roles it is for ("Video Editor"). Empty or unset is everyone.
     * Only the automatic send follows it; a person can still be sent any
     * course by hand.
     */
    roles?: Nullable<string[]>;
    createdById: string;
    updatedById?: Nullable<string>;
  }
>;

export type CourseSendStage = 'TRIAL' | 'HIRED';

export interface CourseAutoSend {
  stage: CourseSendStage;
  /** 1 is the first working day of the trial, or of being hired. */
  workingDay: number;
}

/** One time a course was emailed to someone, and when it is due. */
export type CourseSend = Loose<
  BaseModel & {
    companyId: string;
    courseId: string;
    userId: string;
    email: string;
    name: string;
    /** Their onboarding record, when they have one (its timeline gets a step). */
    onboardingId?: Nullable<string>;
    /** By the course's automatic send, or by a person. */
    how: 'SCHEDULE' | 'MANUAL';
    stage?: Nullable<CourseSendStage>;
    sentById?: Nullable<string>;
    sentAt: string;
    /** YYYY-MM-DD: the day they should have completed it by. */
    dueOn: string;
    note?: Nullable<string>;
  }
>;

/** Which lessons of a course someone has finished. */
export type CourseProgress = Loose<
  BaseModel & {
    courseId: string;
    companyId: string;
    userId: string;
    doneLessonIds: string[];
    completedAt?: Nullable<string>;
  }
>;
