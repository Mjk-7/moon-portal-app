'use client';

import type { User } from '@db/client';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { APPLY_PAGES } from '@/lib/hiring/applyPages';
import {
  EMPLOYMENT_TYPES,
  FIELD_TYPE_META,
  MAX_FIELDS,
  newFieldId,
} from '@/lib/hiring/forms';
import { SHARE_CHANNELS, taggedApplyUrl } from '@/lib/hiring/sources';
import { STARTER_TASKS, TASK_PAGES } from '@/lib/hiring/taskPages';
import { MAX_DELIVERABLES } from '@/lib/hiring/tasks';
import { cn } from '@/lib/utils';
import {
  FORM_FIELD_TYPE,
  type FormField,
  JOB_OPENING_STATUS,
  type JobTask,
  type OpeningEvent,
  type TaskDeliverable,
} from '@/models/hiring';
import { PortalSdk } from '@/utils/services/PortalSdk';

import {
  AdminButton,
  AdminModal,
  CheckBox,
  CopyButton,
  Field,
  Icon,
  IconAction,
  NativeSelect,
  Segmented,
  TextArea,
  TextInput,
} from '../shared/AdminUI';
import { errorText } from '../Workspace/shared';
import {
  applyPreviewUrl,
  applyUrl,
  OPENING_STATUS_META,
  type OpeningRow,
  QUESTION_PRESETS,
  taskPreviewUrl,
  timeAgo,
} from './hiringMeta';

export type OpeningEditorSection =
  | 'details'
  | 'form'
  | 'task'
  | 'links'
  | 'history';

/** One link with copy and open buttons. */
const LinkRow = ({
  icon,
  label,
  hint,
  value,
}: {
  icon: string;
  label: string;
  hint?: string;
  value: string;
}) => (
  <div className="flex flex-col gap-1.5">
    <div className="flex items-center gap-2 text-xs text-neutral-400">
      <Icon name={icon} className="text-[16px]" />
      <span className="font-medium text-neutral-200">{label}</span>
      {hint && <span className="text-neutral-500">{hint}</span>}
    </div>
    <div className="flex items-center gap-2 rounded-lg border border-white/[0.07] bg-neutral-900/60 px-3 py-1.5">
      <span className="min-w-0 flex-1 truncate font-mono text-xs text-neutral-300">
        {value}
      </span>
      <CopyButton value={value} label="Copy" />
      <IconAction
        icon="open_in_new"
        label="Open"
        onClick={() => window.open(value, '_blank')}
      />
    </div>
  </div>
);

/** The opening's links: where people apply, per channel, and the task page. */
const OpeningLinks = ({ opening }: { opening: OpeningRow }) => {
  const live = opening.status === JOB_OPENING_STATUS.OPEN;
  const link = applyUrl(opening.slug);
  return (
    <div className="flex flex-col gap-5">
      {opening.status === JOB_OPENING_STATUS.DRAFT ? (
        <p className="flex items-center gap-2 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 text-sm text-neutral-400">
          <Icon name="info" className="text-[18px]" />
          Publish the opening to get a link candidates can apply through.
        </p>
      ) : (
        <>
          <LinkRow
            icon="link"
            label="Apply link"
            hint={live ? undefined : '· closed, so it shows a closed page'}
            value={link}
          />
          <div className="flex flex-col gap-3">
            <p className="text-xs text-neutral-500">
              Tagged links show which channel each applicant came from, in
              Sources.
            </p>
            {SHARE_CHANNELS.map((channel) => (
              <LinkRow
                key={channel.key}
                icon={channel.icon}
                label={channel.label}
                value={taggedApplyUrl(link, channel.key)}
              />
            ))}
          </div>
        </>
      )}
      <LinkRow
        icon="visibility"
        label="Apply page preview"
        hint={
          opening.applyPage && APPLY_PAGES[opening.applyPage]
            ? `· ${APPLY_PAGES[opening.applyPage].name}`
            : '· standard'
        }
        value={applyPreviewUrl(opening.id)}
      />
      {opening.task ? (
        <LinkRow
          icon="assignment"
          label="Task page preview"
          hint={
            opening.task.page && TASK_PAGES[opening.task.page]
              ? `· ${TASK_PAGES[opening.task.page].name}`
              : undefined
          }
          value={taskPreviewUrl(opening.id)}
        />
      ) : (
        <p className="flex items-center gap-2 text-xs text-neutral-500">
          <Icon name="info" className="text-[16px]" />
          No take-home task yet. Add one under Task to preview its page here.
        </p>
      )}
    </div>
  );
};

type DraftField = FormField & { optionsText?: string };

type DraftTask = {
  page: string;
  brief: string;
  effort: string;
  dueDays: string;
  deliverables: TaskDeliverable[];
  closing: string;
  fields: DraftField[];
};

const toDraftTask = (task: JobTask): DraftTask => ({
  page: task.page ?? '',
  brief: task.brief ?? '',
  effort: task.effort ?? '',
  dueDays: task.dueDays ? String(task.dueDays) : '',
  deliverables: task.deliverables ?? [],
  closing: task.closing ?? '',
  fields: (task.fields ?? []).map(toDraftField),
});

const emptyDraft = {
  title: '',
  department: '',
  location: '',
  employmentType: 'Full-time',
  description: '',
  details: '',
  applyPage: '',
  showcaseVideo: '',
  notes: '',
  screening: '',
  status: JOB_OPENING_STATUS.DRAFT as JOB_OPENING_STATUS,
  fields: [] as DraftField[],
  hiringLeadId: '',
  replyToLead: true,
  task: null as DraftTask | null,
  followUps: {
    nudgeUnopenedDays: '',
    remindBeforeDue: false,
    rejectNoShowDays: '',
  },
};

type DraftFollowUps = (typeof emptyDraft)['followUps'];

/** What the portal sends about the task on its own, each morning. */
const FollowUpsEditor = ({
  value,
  onChange,
  hasDueDate,
}: {
  value: DraftFollowUps;
  onChange: (value: DraftFollowUps) => void;
  hasDueDate: boolean;
}) => {
  const set = <K extends keyof DraftFollowUps>(
    key: K,
    next: DraftFollowUps[K],
  ) => onChange({ ...value, [key]: next });
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-white/[0.07] bg-white/[0.02] p-4">
      <div>
        <p className="flex items-center gap-2 text-sm font-medium text-neutral-100">
          <Icon name="autorenew" className="text-[18px] text-neutral-400" />
          Automatic follow-ups
        </p>
        <p className="mt-0.5 text-xs text-neutral-500">
          Sent each morning from the hiring lead, once per candidate. Each shows
          on the applicant like any other email.
        </p>
      </div>
      <label className="flex flex-wrap items-center gap-2 text-sm text-neutral-300">
        <button
          type="button"
          aria-pressed={!!value.nudgeUnopenedDays}
          onClick={() =>
            set('nudgeUnopenedDays', value.nudgeUnopenedDays ? '' : '2')
          }
        >
          <CheckBox checked={!!value.nudgeUnopenedDays} size="sm" />
        </button>
        Check in with people who haven’t opened the task after
        <NativeSelect
          aria-label="Days before the check-in"
          value={value.nudgeUnopenedDays || '2'}
          disabled={!value.nudgeUnopenedDays}
          onChange={(e) => set('nudgeUnopenedDays', e.target.value)}
          className="h-8 w-24 text-xs"
        >
          {[1, 2, 3, 4, 5, 7].map((d) => (
            <option key={d} value={d}>
              {d} {d === 1 ? 'day' : 'days'}
            </option>
          ))}
        </NativeSelect>
      </label>
      <label
        className={cn(
          'flex flex-wrap items-center gap-2 text-sm text-neutral-300',
          !hasDueDate && 'opacity-50',
        )}
      >
        <button
          type="button"
          aria-pressed={value.remindBeforeDue}
          onClick={() =>
            hasDueDate && set('remindBeforeDue', !value.remindBeforeDue)
          }
        >
          <CheckBox checked={value.remindBeforeDue} size="sm" />
        </button>
        Remind them the day before the task is due
      </label>
      <label
        className={cn(
          'flex flex-wrap items-center gap-2 text-sm text-neutral-300',
          !hasDueDate && 'opacity-50',
        )}
      >
        <button
          type="button"
          aria-pressed={!!value.rejectNoShowDays}
          onClick={() =>
            hasDueDate &&
            set('rejectNoShowDays', value.rejectNoShowDays ? '' : '2')
          }
        >
          <CheckBox checked={!!value.rejectNoShowDays} size="sm" />
        </button>
        Close applications with no task
        <NativeSelect
          aria-label="Days after the due date"
          value={value.rejectNoShowDays || '2'}
          disabled={!value.rejectNoShowDays}
          onChange={(e) => set('rejectNoShowDays', e.target.value)}
          className="h-8 w-24 text-xs"
        >
          {[1, 2, 3, 5, 7, 14].map((d) => (
            <option key={d} value={d}>
              {d} {d === 1 ? 'day' : 'days'}
            </option>
          ))}
        </NativeSelect>
        after the due date, with the “task not sent” email
      </label>
      {!hasDueDate && (
        <p className="text-xs text-neutral-500">
          Set “Due after (days)” above to remind people or close no-shows.
        </p>
      )}
    </div>
  );
};

/** Turns the editor's questions back into form fields. */
const toFields = (draft: DraftField[]): FormField[] =>
  draft.map(({ optionsText, ...field }) => ({
    ...field,
    options: FIELD_TYPE_META[field.type].hasOptions
      ? (optionsText ?? '')
          .split('\n')
          .map((o) => o.trim())
          .filter(Boolean)
      : undefined,
  }));

/** Why a form can't be saved yet, or null. */
const formProblem = (fields: FormField[]) => {
  const unlabelled = fields.findIndex((f) => !f.label.trim());
  if (unlabelled >= 0) return `Question ${unlabelled + 1} needs a label.`;
  const noChoices = fields.find(
    (f) => FIELD_TYPE_META[f.type].hasOptions && !f.options?.length,
  );
  return noChoices ? `Add choices to “${noChoices.label}”.` : null;
};

const toDraftField = (field: FormField): DraftField => ({
  ...field,
  optionsText: (field.options ?? []).join('\n'),
});

const QuestionRow = ({
  field,
  index,
  count,
  onChange,
  onMove,
  onRemove,
}: {
  field: DraftField;
  index: number;
  count: number;
  onChange: (field: DraftField) => void;
  onMove: (direction: -1 | 1) => void;
  onRemove: () => void;
}) => {
  const meta = FIELD_TYPE_META[field.type];
  const [showMore, setShowMore] = useState(!!field.helpText);
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-white/[0.06] text-[18px] text-neutral-400">
          <Icon name={meta.icon} />
        </span>
        <TextInput
          value={field.label}
          onChange={(e) => onChange({ ...field, label: e.target.value })}
          placeholder="Question"
          className="min-w-[180px] flex-1"
        />
        <NativeSelect
          aria-label="Answer type"
          value={field.type}
          onChange={(e) =>
            onChange({ ...field, type: e.target.value as FORM_FIELD_TYPE })
          }
          className="w-40"
        >
          {Object.entries(FIELD_TYPE_META).map(([type, m]) => (
            <option key={type} value={type}>
              {m.label}
            </option>
          ))}
        </NativeSelect>
      </div>

      {meta.hasOptions && (
        <Field label="Choices" hint="One per line.">
          <TextArea
            value={field.optionsText ?? ''}
            onChange={(e) =>
              onChange({ ...field, optionsText: e.target.value })
            }
            placeholder={'Option one\nOption two'}
            className="min-h-[72px]"
          />
        </Field>
      )}
      {field.type === FORM_FIELD_TYPE.CHECKBOX && (
        <Field label="Statement to tick">
          <TextInput
            value={field.placeholder ?? ''}
            onChange={(e) =>
              onChange({ ...field, placeholder: e.target.value })
            }
            placeholder="I agree to the privacy policy"
          />
        </Field>
      )}
      {showMore && (
        <Field label="Help text">
          <TextInput
            value={field.helpText ?? ''}
            onChange={(e) => onChange({ ...field, helpText: e.target.value })}
            placeholder="Shown under the question"
          />
        </Field>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onChange({ ...field, required: !field.required })}
            className={cn(
              'rounded-md border px-2 py-1 text-xs transition-colors',
              field.required
                ? 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                : 'border-white/10 text-neutral-500 hover:text-neutral-300',
            )}
          >
            {field.required ? 'Required' : 'Optional'}
          </button>
          {!showMore && (
            <button
              type="button"
              onClick={() => setShowMore(true)}
              className="text-xs text-neutral-500 hover:text-neutral-300"
            >
              Add help text
            </button>
          )}
        </div>
        <div className="flex items-center">
          <IconAction
            icon="arrow_upward"
            label="Move up"
            disabled={index === 0}
            onClick={() => onMove(-1)}
          />
          <IconAction
            icon="arrow_downward"
            label="Move down"
            disabled={index === count - 1}
            onClick={() => onMove(1)}
          />
          <IconAction
            icon="delete"
            label="Remove question"
            tone="danger"
            onClick={onRemove}
          />
        </div>
      </div>
    </div>
  );
};

/** An editable list of questions, shared by the application and task forms. */
const QuestionList = ({
  fields,
  setFields,
  presets,
}: {
  fields: DraftField[];
  setFields: (update: (fields: DraftField[]) => DraftField[]) => void;
  presets: boolean;
}) => {
  const addField = (field: Omit<DraftField, 'id'>) => {
    if (fields.length >= MAX_FIELDS)
      return toast.error(`A form can have up to ${MAX_FIELDS} questions.`);
    setFields((list) => [
      ...list,
      toDraftField({ ...field, id: newFieldId() }),
    ]);
  };
  return (
    <>
      {fields.map((field, index) => (
        <QuestionRow
          key={field.id}
          field={field}
          index={index}
          count={fields.length}
          onChange={(next) =>
            setFields((list) => list.map((f) => (f.id === field.id ? next : f)))
          }
          onMove={(direction) =>
            setFields((list) => {
              const next = [...list];
              const target = index + direction;
              [next[index], next[target]] = [next[target], next[index]];
              return next;
            })
          }
          onRemove={() =>
            setFields((list) => list.filter((f) => f.id !== field.id))
          }
        />
      ))}

      <div className="flex flex-col gap-2">
        <AdminButton
          size="sm"
          icon="add"
          className="self-start"
          onClick={() =>
            addField({
              label: '',
              type: FORM_FIELD_TYPE.SHORT_TEXT,
              required: false,
            })
          }
        >
          Add question
        </AdminButton>
        {presets && (
          <>
            <p className="pt-2 text-xs uppercase tracking-wide text-neutral-500">
              Common questions
            </p>
            <div className="flex flex-wrap gap-2">
              {QUESTION_PRESETS.filter(
                (preset) => !fields.some((f) => f.label === preset.label),
              ).map((preset) => (
                <button
                  type="button"
                  key={preset.label}
                  onClick={() => addField(preset)}
                  className="flex items-center gap-1.5 rounded-lg border border-white/10 px-2.5 py-1.5 text-xs text-neutral-400 transition-colors hover:border-white/20 hover:text-neutral-100"
                >
                  <Icon
                    name={FIELD_TYPE_META[preset.type].icon}
                    className="text-[14px]"
                  />
                  {preset.label}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </>
  );
};

/** The take-home task: its brief, what to make, and the form to send it. */
const TaskEditor = ({
  task,
  onChange,
}: {
  task: DraftTask | null;
  onChange: (task: DraftTask | null) => void;
}) => {
  if (!task)
    return (
      <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-white/10 p-5 text-sm text-neutral-400">
        <p>
          No task yet. Each candidate gets the task on their own private page,
          sent with the <code>{'{{taskLink}}'}</code> placeholder in an email.
        </p>
        <div className="flex flex-wrap gap-2">
          {Object.entries(STARTER_TASKS).map(([key, starter]) => (
            <AdminButton
              key={key}
              size="sm"
              icon="auto_awesome"
              onClick={() => onChange(toDraftTask(starter))}
            >
              Start from the {TASK_PAGES[key]?.name.toLowerCase() ?? key} brief
            </AdminButton>
          ))}
          <AdminButton
            size="sm"
            tone="ghost"
            icon="add"
            onClick={() =>
              onChange(toDraftTask({ brief: '', deliverables: [], fields: [] }))
            }
          >
            Write one
          </AdminButton>
        </div>
      </div>
    );

  const set = <K extends keyof DraftTask>(key: K, value: DraftTask[K]) =>
    onChange({ ...task, [key]: value });
  const setDeliverable = (i: number, next: TaskDeliverable | null) =>
    set(
      'deliverables',
      next
        ? task.deliverables.map((d, j) => (j === i ? next : d))
        : task.deliverables.filter((_, j) => j !== i),
    );

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Intro" hint="The designed scenes before the brief.">
          <NativeSelect
            value={task.page}
            onChange={(e) => set('page', e.target.value)}
          >
            <option value="">None, just the brief</option>
            {Object.values(TASK_PAGES).map((page) => (
              <option key={page.key} value={page.key}>
                {page.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Time it takes">
          <TextInput
            value={task.effort}
            onChange={(e) => set('effort', e.target.value)}
            placeholder="About 3 to 4 hours"
          />
        </Field>
        <Field
          label="Due after (days)"
          hint="Counted from the first task email. They can send again until then."
        >
          <TextInput
            type="number"
            min={1}
            value={task.dueDays}
            onChange={(e) => set('dueDays', e.target.value)}
            placeholder="4"
          />
        </Field>
      </div>
      <Field label="Brief" hint="Blank lines separate paragraphs.">
        <TextArea
          value={task.brief}
          onChange={(e) => set('brief', e.target.value)}
          className="min-h-[120px]"
        />
      </Field>

      <Field label="What to make">
        <div className="flex flex-col gap-2">
          {task.deliverables.map((d, i) => (
            <div
              key={i}
              className="flex flex-col gap-2 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3"
            >
              <div className="flex items-center gap-2">
                <span className="w-6 text-xs text-neutral-500">{i + 1}</span>
                <TextInput
                  value={d.title}
                  onChange={(e) =>
                    setDeliverable(i, { ...d, title: e.target.value })
                  }
                  placeholder="The storyboard"
                  className="flex-1"
                />
                <IconAction
                  icon="delete"
                  label="Remove"
                  tone="danger"
                  onClick={() => setDeliverable(i, null)}
                />
              </div>
              <TextArea
                value={d.body}
                onChange={(e) =>
                  setDeliverable(i, { ...d, body: e.target.value })
                }
                placeholder="What it is and what good looks like."
                className="min-h-[72px]"
              />
            </div>
          ))}
          {task.deliverables.length < MAX_DELIVERABLES && (
            <AdminButton
              size="sm"
              icon="add"
              className="self-start"
              onClick={() =>
                set('deliverables', [
                  ...task.deliverables,
                  { title: '', body: '' },
                ])
              }
            >
              Add something to make
            </AdminButton>
          )}
        </div>
      </Field>
      <Field label="Last line" hint="Shown under the list, in handwriting.">
        <TextInput
          value={task.closing}
          onChange={(e) => set('closing', e.target.value)}
          placeholder="Go further, if you like."
        />
      </Field>

      <p className="pt-2 text-xs uppercase tracking-wide text-neutral-500">
        Submission form · the link already knows their name and email
      </p>
      <QuestionList
        fields={task.fields}
        setFields={(update) => set('fields', update(task.fields))}
        presets={false}
      />

      <AdminButton
        size="sm"
        tone="ghost"
        icon="delete"
        className="self-start"
        onClick={() => onChange(null)}
      >
        Remove the task
      </AdminButton>
    </div>
  );
};

const OPENING_EVENT_ICON: Record<OpeningEvent['type'], string> = {
  CREATED: 'add_circle',
  EDITED: 'edit',
  STATUS: 'published_with_changes',
  LEAD: 'person',
};

/** Who changed the opening, and what, newest first. */
const OpeningHistory = ({
  opening,
  users,
}: {
  opening: OpeningRow;
  users: User[];
}) => {
  const nameOf = (id?: string | null) =>
    users.find((u) => u.id === id)?.name || 'A teammate';
  const events = [...(opening.history ?? [])].reverse();

  const sentence = (event: OpeningEvent) => {
    const who = event.byClaude ? 'Claude' : nameOf(event.byUserId);
    if (event.type === 'CREATED') return `${who} created the opening`;
    if (event.type === 'EDITED') return `${who} edited the ${event.text}`;
    if (event.type === 'LEAD') {
      if (!event.to)
        return `${who} removed ${nameOf(event.from)} as hiring lead`;
      return `${who} made ${nameOf(event.to)} the hiring lead${event.from ? `, instead of ${nameOf(event.from)}` : ''}`;
    }
    const verb = {
      OPEN: event.from === JOB_OPENING_STATUS.DRAFT ? 'opened' : 'reopened',
      CLOSED: 'closed',
      ARCHIVED: 'archived',
    }[event.to ?? ''];
    return verb ? `${who} ${verb} it` : `${who} moved it back to draft`;
  };

  return (
    <div className="flex flex-col gap-3">
      {events.length ? (
        <ol className="flex flex-col gap-3">
          {events.map((event, i) => (
            <li
              key={`${event.at}-${i}`}
              className="flex items-start gap-3 text-sm text-neutral-300"
            >
              <Icon
                name={OPENING_EVENT_ICON[event.type]}
                className="mt-0.5 text-[16px] text-neutral-500"
              />
              <span className="min-w-0 flex-1">{sentence(event)}</span>
              <span
                className="shrink-0 text-xs text-neutral-500"
                title={new Date(event.at).toLocaleString()}
              >
                {timeAgo(event.at)}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-neutral-400">
          No changes recorded yet. The next change to this opening will show
          here, with who made it.
        </p>
      )}
    </div>
  );
};

type LeadOption = { id: string; name: string };

export const OpeningEditor = ({
  open,
  onOpenChange,
  companyId,
  opening,
  users,
  onSaved,
  initialSection = 'details',
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  companyId: string;
  opening: OpeningRow | null;
  users: User[];
  onSaved: (opening: OpeningRow) => void;
  /** The part to open on, e.g. Links from the opening's link button. */
  initialSection?: OpeningEditorSection;
}) => {
  const [draft, setDraft] = useState(emptyDraft);
  const [section, setSection] = useState<OpeningEditorSection>('details');
  const [saving, setSaving] = useState(false);
  const [members, setMembers] = useState<LeadOption[] | null>(null);

  useEffect(() => {
    if (!open) return;
    setSection(
      opening || initialSection !== 'links' ? initialSection : 'details',
    );
    setDraft(
      opening
        ? {
            title: opening.title,
            department: opening.department ?? '',
            location: opening.location ?? '',
            employmentType: opening.employmentType ?? '',
            description: opening.description ?? '',
            details: opening.details ?? '',
            applyPage: opening.applyPage ?? '',
            showcaseVideo: opening.showcaseVideo ?? '',
            notes: opening.notes ?? '',
            screening: opening.screening ?? '',
            status: opening.status,
            fields: (opening.fields ?? []).map(toDraftField),
            hiringLeadId: opening.hiringLeadId ?? '',
            replyToLead: opening.replyToLead ?? true,
            task: opening.task ? toDraftTask(opening.task) : null,
            followUps: {
              nudgeUnopenedDays: opening.followUps?.nudgeUnopenedDays
                ? String(opening.followUps.nudgeUnopenedDays)
                : '',
              remindBeforeDue: !!opening.followUps?.remindBeforeDue,
              rejectNoShowDays: opening.followUps?.rejectNoShowDays
                ? String(opening.followUps.rejectNoShowDays)
                : '',
            },
          }
        : {
            ...emptyDraft,
            fields: [
              {
                id: newFieldId(),
                label: 'Resume / CV',
                type: FORM_FIELD_TYPE.FILE,
                required: true,
              },
            ],
          },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, opening]);

  // The lead is one of the company's members; without access to the member
  // list, everyone the admin can see is offered and the server checks.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    PortalSdk.getData(`/api/companies/${companyId}/members`, null)
      .then((res) => {
        if (cancelled) return;
        const list: Array<{ userId: string; user?: { name?: string } }> =
          res?.data?.members ?? [];
        setMembers(
          list.map((m) => ({
            id: m.userId,
            name:
              m.user?.name ||
              users.find((u) => u.id === m.userId)?.name ||
              m.userId,
          })),
        );
      })
      .catch(() => !cancelled && setMembers(null));
    return () => {
      cancelled = true;
    };
  }, [open, companyId, users]);

  const leadOptions: LeadOption[] =
    members ??
    users.map((u) => ({ id: u.id, name: u.name || u.email || u.id }));

  const set = <K extends keyof typeof emptyDraft>(
    key: K,
    value: (typeof emptyDraft)[K],
  ) => setDraft((d) => ({ ...d, [key]: value }));

  const setFields = (update: (fields: DraftField[]) => DraftField[]) =>
    setDraft((d) => ({ ...d, fields: update(d.fields) }));

  const save = async () => {
    if (!draft.title.trim()) {
      setSection('details');
      return toast.error('Give the opening a title.');
    }
    const fields = toFields(draft.fields);
    const problem = formProblem(fields);
    if (problem) {
      setSection('form');
      return toast.error(problem);
    }
    const task: JobTask | null = draft.task
      ? {
          page: draft.task.page || null,
          brief: draft.task.brief,
          effort: draft.task.effort || null,
          dueDays: Number(draft.task.dueDays) || null,
          deliverables: draft.task.deliverables,
          closing: draft.task.closing || null,
          fields: toFields(draft.task.fields),
        }
      : null;
    const taskProblem = task && formProblem(task.fields);
    if (taskProblem) {
      setSection('task');
      return toast.error(`Task form: ${taskProblem}`);
    }

    setSaving(true);
    try {
      const hasDue = !!task?.dueDays;
      const payload = {
        ...draft,
        fields,
        task,
        followUps: task
          ? {
              nudgeUnopenedDays:
                Number(draft.followUps.nudgeUnopenedDays) || null,
              remindBeforeDue: hasDue && draft.followUps.remindBeforeDue,
              rejectNoShowDays: hasDue
                ? Number(draft.followUps.rejectNoShowDays) || null
                : null,
            }
          : null,
        hiringLeadId: draft.hiringLeadId || null,
      };
      const res = opening
        ? await PortalSdk.patchData(
            `/api/hiring/openings/${opening.id}`,
            payload,
          )
        : await PortalSdk.postData('/api/hiring/openings', {
            ...payload,
            companyId,
          });
      toast.success(opening ? 'Opening saved' : 'Opening created');
      onSaved(res.data.opening);
      onOpenChange(false);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminModal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      icon="work"
      title={opening ? 'Edit opening' : 'New opening'}
      description="Candidates always give their name and email; add any other questions below."
      footer={
        <>
          <AdminButton
            tone="ghost"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </AdminButton>
          <AdminButton tone="primary" size="sm" loading={saving} onClick={save}>
            {opening ? 'Save' : 'Create opening'}
          </AdminButton>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <Segmented
          value={section}
          onChange={setSection}
          options={[
            { value: 'details', label: 'Details', icon: 'description' },
            {
              value: 'form',
              label: 'Application form',
              icon: 'list_alt',
              count: draft.fields.length,
            },
            { value: 'task', label: 'Task', icon: 'assignment' },
            ...(opening
              ? [
                  { value: 'links' as const, label: 'Links', icon: 'link' },
                  {
                    value: 'history' as const,
                    label: 'History',
                    icon: 'history',
                  },
                ]
              : []),
          ]}
        />

        {section === 'details' ? (
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Title" required className="md:col-span-2">
              <TextInput
                autoFocus
                value={draft.title}
                onChange={(e) => set('title', e.target.value)}
                placeholder="Senior React developer"
              />
            </Field>
            <Field label="Department">
              <TextInput
                value={draft.department}
                onChange={(e) => set('department', e.target.value)}
                placeholder="Engineering"
              />
            </Field>
            <Field label="Location">
              <TextInput
                value={draft.location}
                onChange={(e) => set('location', e.target.value)}
                placeholder="Remote, India"
              />
            </Field>
            <Field label="Employment type">
              <NativeSelect
                value={draft.employmentType}
                onChange={(e) => set('employmentType', e.target.value)}
              >
                <option value="">Not specified</option>
                {EMPLOYMENT_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field
              label="Status"
              hint={OPENING_STATUS_META[draft.status]?.hint}
            >
              <NativeSelect
                value={draft.status}
                onChange={(e) =>
                  set('status', e.target.value as JOB_OPENING_STATUS)
                }
              >
                {[
                  JOB_OPENING_STATUS.DRAFT,
                  JOB_OPENING_STATUS.OPEN,
                  JOB_OPENING_STATUS.CLOSED,
                ].map((status) => (
                  <option key={status} value={status}>
                    {OPENING_STATUS_META[status].label}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field
              label="Hiring lead"
              className="md:col-span-2"
              hint="The person candidates will work with."
            >
              <NativeSelect
                value={draft.hiringLeadId}
                onChange={(e) => set('hiringLeadId', e.target.value)}
              >
                <option value="">Nobody yet</option>
                {leadOptions.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <button
              type="button"
              role="checkbox"
              aria-checked={draft.replyToLead}
              onClick={() => set('replyToLead', !draft.replyToLead)}
              className="flex items-start gap-2 text-left text-sm text-neutral-200 md:col-span-2"
            >
              <CheckBox
                checked={draft.replyToLead}
                size="sm"
                className="mt-0.5"
              />
              <span>
                Reply to hiring lead
                <span className="block text-xs text-neutral-500">
                  Candidates&apos; replies go to the lead. Turn off for HR
                  emails, so replies go to the careers inbox. You can change it
                  on each email too.
                </span>
              </span>
            </button>
            <Field
              label="Summary"
              className="md:col-span-2"
              hint="A few lines at the top of the apply page."
            >
              <TextArea
                value={draft.description}
                onChange={(e) => set('description', e.target.value)}
                placeholder="Who you are and what the role is, in two or three sentences."
                className="min-h-[110px]"
              />
            </Field>
            <Field
              label="Full details"
              className="md:col-span-2"
              hint="Shown below the summary, where candidates can read more. Start lines with - or * for bullets; a short line above them becomes a heading, and **text** is bold."
            >
              <TextArea
                value={draft.details}
                onChange={(e) => set('details', e.target.value)}
                placeholder={
                  'Requirements\n- …\n\nResponsibilities\n- …\n\nPay and perks\n- …'
                }
                className="min-h-[200px]"
              />
            </Field>
            <Field
              label="Apply page"
              hint="A designed page instead of the standard one. It still uses the summary (its first paragraph is the headline) and the details (each section a card)."
            >
              <NativeSelect
                value={draft.applyPage}
                onChange={(e) => set('applyPage', e.target.value)}
              >
                <option value="">Standard</option>
                {Object.values(APPLY_PAGES).map((page) => (
                  <option key={page.key} value={page.key}>
                    {page.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field
              label="Showcase video"
              hint="A YouTube link, played at the top of a designed apply page."
            >
              <TextInput
                value={draft.showcaseVideo}
                onChange={(e) => set('showcaseVideo', e.target.value)}
                placeholder="https://youtu.be/…"
              />
            </Field>
            <Field
              label={
                <>
                  <Icon name="lock" className="text-[14px]" />
                  Internal notes
                </>
              }
              className="md:col-span-2"
              hint="Only the hiring team sees these: budget, who interviews, what to look for."
            >
              <TextArea
                value={draft.notes}
                onChange={(e) => set('notes', e.target.value)}
                className="min-h-[110px]"
              />
            </Field>
            <Field
              label={
                <>
                  <Icon name="fact_check" className="text-[14px]" />
                  Screening requirements
                </>
              }
              className="md:col-span-2"
              hint="What someone must show to be shortlisted. Claude reads this whenever it screens applicants for this opening, and can write it for you too. Candidates never see it."
            >
              <TextArea
                value={draft.screening}
                onChange={(e) => set('screening', e.target.value)}
                placeholder={
                  'Must have\n- A portfolio with at least 3 finished pieces\n- …\n\nDeal-breakers\n- …\n\nNice to have\n- …'
                }
                className="min-h-[140px]"
              />
            </Field>
          </div>
        ) : section === 'form' ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 text-sm text-neutral-400">
              <span className="flex items-center gap-2">
                <Icon name="lock" className="text-[16px]" />
                Full name and email are always asked first.
              </span>
            </div>
            <QuestionList fields={draft.fields} setFields={setFields} presets />
          </div>
        ) : section === 'links' && opening ? (
          <OpeningLinks opening={opening} />
        ) : section === 'history' && opening ? (
          <OpeningHistory opening={opening} users={users} />
        ) : (
          <div className="flex flex-col gap-4">
            <TaskEditor
              task={draft.task}
              onChange={(task) => set('task', task)}
            />
            {draft.task && (
              <FollowUpsEditor
                value={draft.followUps}
                onChange={(followUps) => set('followUps', followUps)}
                hasDueDate={!!Number(draft.task.dueDays)}
              />
            )}
          </div>
        )}
      </div>
    </AdminModal>
  );
};
