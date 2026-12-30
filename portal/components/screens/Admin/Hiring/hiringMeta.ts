import type { JobApplication, JobOpening, User } from '@db/client';

import {
  APPLICATION_STAGE,
  FORM_FIELD_TYPE,
  type HIRING_EMAIL_STATUS,
} from '@/models/hiring';

import type { PillTone } from '../shared/AdminUI';

export type StageCounts = Record<APPLICATION_STAGE, number> & {
  total: number;
};

export type OpeningRow = JobOpening & { counts: StageCounts };
export type ApplicationRow = JobApplication;

export const STAGE_META: Record<
  APPLICATION_STAGE,
  { label: string; tone: PillTone; icon: string; color: string }
> = {
  APPLIED: { label: 'Applied', tone: 'info', icon: 'inbox', color: '#0ea5e9' },
  SHORTLISTED: {
    label: 'Shortlisted',
    tone: 'purple',
    icon: 'star',
    color: '#a855f7',
  },
  TASK: {
    label: 'Task',
    tone: 'warning',
    icon: 'assignment',
    color: '#f59e0b',
  },
  TASK_REVIEW: {
    label: 'Task review',
    tone: 'info',
    icon: 'rate_review',
    color: '#6366f1',
  },
  INTERVIEW: {
    label: 'Interview',
    tone: 'warning',
    icon: 'forum',
    color: '#f97316',
  },
  FINAL_REVIEW: {
    label: 'Final review',
    tone: 'purple',
    icon: 'how_to_vote',
    color: '#d946ef',
  },
  OFFER: {
    label: 'Offer',
    tone: 'positive',
    icon: 'handshake',
    color: '#14b8a6',
  },
  HIRED: {
    label: 'Hired',
    tone: 'positive',
    icon: 'verified',
    color: '#10b981',
  },
  REJECTED: {
    label: 'Rejected',
    tone: 'danger',
    icon: 'block',
    color: '#f43f5e',
  },
};

/** When someone last moved into Final review, or null if they aren't there. */
export const finalReviewSince = (
  a: Pick<ApplicationRow, 'stage' | 'history'>,
): string | null => {
  if (a.stage !== APPLICATION_STAGE.FINAL_REVIEW) return null;
  const moves = (a.history ?? []).filter(
    (e) =>
      e.type === 'STAGE_CHANGED' && e.to === APPLICATION_STAGE.FINAL_REVIEW,
  );
  return moves[moves.length - 1]?.at ?? null;
};

export const EMAIL_STATUS_META: Record<
  HIRING_EMAIL_STATUS,
  { label: string; tone: PillTone; icon: string; hint: string }
> = {
  SENT: {
    label: 'Sent',
    tone: 'neutral',
    icon: 'send',
    hint: 'Handed to the email service.',
  },
  DELAYED: {
    label: 'Delayed',
    tone: 'warning',
    icon: 'schedule',
    hint: 'Their mail server hasn’t accepted it yet. It will keep trying.',
  },
  DELIVERED: {
    label: 'Delivered',
    tone: 'info',
    icon: 'mark_email_unread',
    hint: 'In their inbox.',
  },
  OPENED: {
    label: 'Opened',
    tone: 'positive',
    icon: 'mark_email_read',
    hint: 'They opened it.',
  },
  CLICKED: {
    label: 'Clicked',
    tone: 'positive',
    icon: 'ads_click',
    hint: 'They opened it and clicked a link.',
  },
  BOUNCED: {
    label: 'Bounced',
    tone: 'danger',
    icon: 'unsubscribe',
    hint: 'Their address rejected it. Check the email address.',
  },
  COMPLAINED: {
    label: 'Marked as spam',
    tone: 'danger',
    icon: 'report',
    hint: 'They marked it as spam.',
  },
  FAILED: {
    label: 'Failed',
    tone: 'danger',
    icon: 'error',
    hint: 'It was not sent.',
  },
};

export const OPENING_STATUS_META: Record<
  string,
  { label: string; tone: PillTone; hint: string }
> = {
  DRAFT: {
    label: 'Draft',
    tone: 'neutral',
    hint: 'Only your team can see it. The apply link does not work yet.',
  },
  OPEN: {
    label: 'Open',
    tone: 'positive',
    hint: 'Anyone with the link can apply.',
  },
  CLOSED: {
    label: 'Closed',
    tone: 'warning',
    hint: 'The apply page says applications are closed.',
  },
  ARCHIVED: {
    label: 'Archived',
    tone: 'neutral',
    hint: 'Hidden from the hiring tab.',
  },
};

/** Common questions HR can add with one click. */
export const QUESTION_PRESETS: Array<{
  label: string;
  type: FORM_FIELD_TYPE;
  required?: boolean;
  options?: string[];
  placeholder?: string;
}> = [
  { label: 'Resume / CV', type: FORM_FIELD_TYPE.FILE, required: true },
  { label: 'Phone number', type: FORM_FIELD_TYPE.PHONE },
  { label: 'LinkedIn profile', type: FORM_FIELD_TYPE.URL },
  { label: 'Portfolio or GitHub', type: FORM_FIELD_TYPE.URL },
  { label: 'Years of experience', type: FORM_FIELD_TYPE.NUMBER },
  { label: 'Current location', type: FORM_FIELD_TYPE.SHORT_TEXT },
  {
    label: 'Notice period',
    type: FORM_FIELD_TYPE.SELECT,
    options: ['Immediate', '15 days', '30 days', '60 days', '90 days'],
  },
  { label: 'Expected salary', type: FORM_FIELD_TYPE.SHORT_TEXT },
  { label: 'Why do you want to join us?', type: FORM_FIELD_TYPE.LONG_TEXT },
];

export const applyUrl = (slug: string) =>
  `${typeof window === 'undefined' ? '' : window.location.origin}/apply/${slug}`;

/** The hiring team's preview of an opening's apply page, drafts included. */
export const applyPreviewUrl = (openingId: string) =>
  `${typeof window === 'undefined' ? '' : window.location.origin}/apply/preview/${openingId}`;

/** The hiring team's preview of an opening's task page, as a candidate sees it. */
export const taskPreviewUrl = (openingId: string) =>
  `${typeof window === 'undefined' ? '' : window.location.origin}/task/preview/${openingId}`;

/**
 * A direct link to one applicant's profile in the Hiring tab, for sharing
 * with teammates. It opens for anyone who can see hiring in that company.
 */
export const applicantUrl = (
  a: Pick<ApplicationRow, 'id' | 'companyId' | 'openingId'>,
) =>
  `${typeof window === 'undefined' ? '' : window.location.origin}/hiring?view=opening&company=${a.companyId}&opening=${a.openingId}&application=${a.id}`;

export const timeAgo = (value?: string | Date | null) => {
  if (!value) return '';
  const seconds = Math.round((Date.now() - new Date(value).getTime()) / 1000);
  if (Number.isNaN(seconds)) return '';
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(value).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
  });
};

/* ------------------------------ menu sections ----------------------------- */

/** The opening an email is about, for the composer outside the board. */
export type ComposeOpening = {
  id: string;
  title: string;
  hiringLeadId?: string | null;
  replyToLead?: boolean | null;
};

/** What the hiring tab gives each of its sections. */
export interface HiringSectionProps {
  companyId: string;
  companyName: string;
  canEdit: boolean;
  users: User[];
  /**
   * Opens one applicant's panel over the current section; `onUpdated` hears
   * about every change made there.
   */
  openApplicant: (
    a: Pick<ApplicationRow, 'id' | 'openingId'>,
    onUpdated?: (application: ApplicationRow) => void,
  ) => void;
  /** Opens the composer for these applicants of one opening. */
  compose: (input: {
    recipients: ApplicationRow[];
    opening: ComposeOpening;
    template?: string | null;
    /** Each applicant's own role, when they come from several openings. */
    roleOf?: (application: ApplicationRow) => string;
    /** Refuses a send that would pass the day's email limit. */
    capDaily?: boolean;
    /** Called with the updated applicants once sent. */
    onSent?: (applications: ApplicationRow[]) => void;
  }) => void;
}

export const DAY_MS = 86400000;

/** "Mon 3 Nov" in the viewer's timezone. */
export const shortDay = (value: string | Date) =>
  new Date(value).toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });

/** "10:30" in the viewer's timezone. */
export const shortTime = (value: string | Date) =>
  new Date(value).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });

/** How long ago, in whole days: "today", "1 day", "5 days". */
export const daysSince = (value?: string | Date | null) => {
  if (!value) return '';
  const days = Math.floor((Date.now() - new Date(value).getTime()) / DAY_MS);
  if (Number.isNaN(days)) return '';
  return days <= 0 ? 'today' : days === 1 ? '1 day' : `${days} days`;
};
