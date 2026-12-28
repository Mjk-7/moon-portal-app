'use client';

import * as Dialog from '@radix-ui/react-dialog';
import * as Popover from '@radix-ui/react-popover';
import dayjs from 'dayjs';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { cn } from '@/lib/utils';
import { useAppSelector } from '@/utils/redux/store';
import { PortalSdk } from '@/utils/services/PortalSdk';

import { Icon, Pill, Spin, UserAvatar } from '../Admin/shared/AdminUI';
import { DatePopover } from './DayLog/DatePopover';
import type { TaskRowStatus } from './DayLog/sheetParts';
import { StatusIcon } from './DayLog/sheetParts';
import type { Member } from './DayLog/TaskActions';
import { membersOf } from './DayLog/TaskActions';
import { hasDetails, Linked, TaskDetails } from './DayLog/TaskInfo';
import type { DayMeeting, DayTask } from './DayLog/useDay';

/*
 * A task's full information in one dialog, opened by clicking a task on
 * My Worklogs, a project's tasks, or the team panel: its project, status,
 * days, who it is for, its goal, how to do it, its meeting, and every note
 * and update logged under it, newest first.
 *
 * Whoever may change the task changes it right here, by clicking what they
 * want to change: its name, status, project, days, size, people, goal and
 * details. What it does not have yet is added the same way ("Due date",
 * "Add details", "Add to a goal"). The person adds, rewrites and deletes
 * their own notes. A closed task (done, failed or archived) is locked:
 * only its person opens it again, from its status (lib/daywork isLocked).
 */

type ViewPoint = {
  id: string;
  userId: string;
  date: string;
  text?: string | null;
  status?: string | null;
  by: string;
  at: string;
};

type ViewPerson = { id: string; name?: string | null; avatar?: string | null };

type TaskView = {
  task: {
    id: string;
    title: string;
    description?: string | null;
    status: string;
    flag?: string | null;
    size?: string | null;
    forDate?: string | null;
    dueDate?: string | null;
    completedAt?: string | null;
    failedOn?: string | null;
    madeBy?: string | null;
    goalId?: string | null;
    projectId?: string | null;
    companyId?: string | null;
    ownerId?: string | null;
    createdById?: string | null;
    assigneeIds?: string[];
    completedByIds?: string[];
    createdAt?: string;
    meeting?: DayMeeting;
  };
  points: ViewPoint[];
  mine: boolean;
  /** May change the task (theirs, or they edit the project's tasks). */
  canEdit?: boolean;
  /** Done, failed or archived: changed only once it is opened again. */
  locked?: boolean;
  personal?: boolean;
  project: {
    id: string;
    name: string;
    color: string | null;
    logo: string | null;
    goals: { id: string; title: string; kind: string }[];
  } | null;
  people: ViewPerson[];
};

type NavProject = {
  id: string;
  companyId: string;
  name: string;
  color?: string | null;
  logo?: string | null;
};
type NavCompany = { id: string; name: string; isPersonal?: boolean };

type Tone = 'info' | 'positive' | 'warning' | 'danger' | 'neutral';

const POINT_STATUS: Record<string, { label: string; tone: Tone }> = {
  doing: { label: 'Doing', tone: 'info' },
  paused: { label: 'Paused', tone: 'neutral' },
  done: { label: 'Done', tone: 'positive' },
  not_done: { label: 'Not done', tone: 'neutral' },
  failed: { label: 'Failed', tone: 'danger' },
  blocked: { label: 'Blocked', tone: 'danger' },
  waiting: { label: 'Waiting', tone: 'warning' },
};

/** The statuses the person picks from, as the day routes take them. */
const MOVES: { key: string; label: string; hint: string }[] = [
  { key: 'todo', label: 'To do', hint: 'Not started' },
  { key: 'doing', label: 'Doing', hint: 'Under way' },
  { key: 'paused', label: 'Paused', hint: 'Set aside' },
  { key: 'waiting', label: 'Waiting', hint: 'On someone' },
  { key: 'blocked', label: 'Blocked', hint: 'Stopped' },
  { key: 'done', label: 'Done', hint: 'Finished' },
  { key: 'failed', label: 'Failed', hint: 'Not done' },
  { key: 'archived', label: 'Archived', hint: 'Out of lists' },
];

/** The task's status as a move key. */
const moveOf = (task: TaskView['task']): string => {
  if (task.status === 'DONE') return 'done';
  if (task.status === 'ARCHIVED') return 'archived';
  if (task.status === 'IGNORED' || task.failedOn) return 'failed';
  if (task.flag && MOVES.some((m) => m.key === task.flag)) return task.flag;
  if (task.status === 'IN_PROGRESS' || task.status === 'IN_REVIEW')
    return 'doing';
  return 'todo';
};

const toneOf = (move: string): Tone =>
  move === 'todo' || move === 'archived'
    ? 'neutral'
    : (POINT_STATUS[move]?.tone ?? 'neutral');

const iconOf = (move: string): TaskRowStatus =>
  move === 'todo' ? null : (move as TaskRowStatus);

const dayText = (date?: string | null) => {
  if (!date) return '';
  const d = dayjs(date);
  const today = dayjs().startOf('day');
  const diff = d.startOf('day').diff(today, 'day');
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  return d.format(d.year() === today.year() ? 'ddd D MMM' : 'ddd D MMM YYYY');
};

const errorText = (e: any, fallback: string) =>
  e?.error || e?.message || fallback;

/** Over the dialog (z 1500). */
const LAYER = 'z-[1510]';

const menuBox = cn(
  'auto-theme w-64 overflow-hidden rounded-xl border border-white/10 bg-neutral-900 p-1 text-sm text-neutral-200 shadow-2xl shadow-black/50 auto-light:border-black/10 auto-light:bg-white auto-light:text-neutral-800 auto-light:shadow-black/10',
  LAYER,
);

const menuRow =
  'flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] hover:bg-white/[0.06] disabled:opacity-40 auto-light:hover:bg-black/[0.05]';

/** A fact on the line under the name; a button when it can be changed. */
const chip = (editable: boolean, extra?: string | false) =>
  cn(
    '-mx-1 inline-flex items-center gap-1 rounded-md px-1 py-0.5',
    editable &&
      'hover:bg-white/[0.06] hover:text-neutral-200 auto-light:hover:bg-black/[0.05] auto-light:hover:text-neutral-800',
    extra,
  );

/** The "+ …" for something the task does not have yet. */
const addChip =
  'inline-flex items-center gap-1 rounded-md border border-dashed border-white/15 px-1.5 py-0.5 text-neutral-500 hover:border-white/30 hover:text-neutral-200 auto-light:border-black/15 auto-light:hover:border-black/30 auto-light:hover:text-neutral-800';

type PickItem = {
  key: string;
  label: string;
  hint?: string;
  group?: string;
  leading?: ReactNode;
  selected?: boolean;
  onPick: () => void;
};

/** A small menu over the dialog: a list of choices, searchable when long. */
const PickMenu = ({
  trigger,
  title,
  items,
  disabled,
  loading,
  onOpen,
  empty = 'Nothing to pick.',
}: {
  trigger: ReactNode;
  title?: string;
  items: PickItem[];
  disabled?: boolean;
  loading?: boolean;
  onOpen?: () => void;
  empty?: string;
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const searchable = items.length > 8;
  const q = query.trim().toLowerCase();
  const shown = q
    ? items.filter((i) =>
        `${i.label} ${i.hint ?? ''} ${i.group ?? ''}`.toLowerCase().includes(q),
      )
    : items;
  if (disabled) return <>{trigger}</>;
  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        setQuery('');
        if (o) onOpen?.();
      }}
    >
      <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className={menuBox}
        >
          {title && (
            <p className="px-2.5 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
              {title}
            </p>
          )}
          {searchable && (
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search"
              className="mb-1 w-full rounded-lg bg-white/[0.04] px-2.5 py-1.5 text-[13px] placeholder:text-neutral-600 focus:outline-none auto-light:bg-black/[0.03] auto-light:placeholder:text-neutral-400"
            />
          )}
          <div className="max-h-72 overflow-y-auto">
            {loading ? (
              <p className="flex items-center gap-2 px-2.5 py-2 text-xs text-neutral-500">
                <Spin className="size-3" /> Loading…
              </p>
            ) : shown.length === 0 ? (
              <p className="px-2.5 py-2 text-xs text-neutral-500">{empty}</p>
            ) : (
              shown.map((item, i) => (
                <div key={item.key}>
                  {item.group && item.group !== shown[i - 1]?.group && (
                    <p className="px-2.5 pb-0.5 pt-2 text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
                      {item.group}
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      item.onPick();
                    }}
                    className={menuRow}
                  >
                    {item.leading}
                    <span className="min-w-0 flex-1 truncate">
                      {item.label}
                    </span>
                    {item.hint && (
                      <span className="shrink-0 text-[11px] text-neutral-500">
                        {item.hint}
                      </span>
                    )}
                    {item.selected && (
                      <Icon name="check" className="text-[15px]" />
                    )}
                  </button>
                </div>
              ))
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
};

const ProjectMark = ({
  project,
  size = 20,
}: {
  project: { name: string; color?: string | null; logo?: string | null };
  size?: number;
}) =>
  project.logo ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={project.logo}
      alt=""
      style={{ width: size, height: size }}
      className="shrink-0 rounded-md object-cover"
    />
  ) : (
    <span
      style={{
        width: size,
        height: size,
        backgroundColor: project.color ?? '#525252',
      }}
      className="flex shrink-0 items-center justify-center rounded-md text-[10px] font-bold text-white"
    >
      {project.name.charAt(0).toUpperCase()}
    </span>
  );

/**
 * Words that turn into a box to write in when clicked: Enter (Ctrl+Enter
 * when it takes lines) or clicking away saves, Escape leaves it as it was.
 */
const EditableText = ({
  value,
  editable,
  multiline,
  placeholder,
  onSave,
  className,
  children,
}: {
  value: string;
  editable: boolean;
  multiline?: boolean;
  placeholder?: string;
  onSave: (text: string) => void;
  className?: string;
  /** What shows while not editing (the value by default). */
  children?: ReactNode;
}) => {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!editing) setText(value);
  }, [value, editing]);
  useEffect(() => {
    const el = ref.current;
    if (!editing || !el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [editing]);
  // Grows with its words.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [text, editing]);

  const finish = (keep: boolean) => {
    setEditing(false);
    const next = multiline ? text.trim() : text.replace(/\s+/g, ' ').trim();
    if (keep && next !== value.trim()) onSave(next);
    else setText(value);
  };

  if (!editing)
    return editable ? (
      <button
        type="button"
        onClick={() => setEditing(true)}
        title="Click to change"
        className={cn(
          'block w-full rounded-md text-left hover:bg-white/[0.04] auto-light:hover:bg-black/[0.03]',
          className,
        )}
      >
        {children ?? value}
      </button>
    ) : (
      <div className={className}>{children ?? value}</div>
    );

  return (
    <textarea
      ref={ref}
      value={text}
      rows={1}
      placeholder={placeholder}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          // Leaves the words, not the dialog.
          e.preventDefault();
          e.stopPropagation();
          finish(false);
        }
        if (
          e.key === 'Enter' &&
          !e.nativeEvent.isComposing &&
          (!multiline || e.metaKey || e.ctrlKey)
        ) {
          e.preventDefault();
          finish(true);
        }
      }}
      className={cn(
        'block w-full resize-none rounded-md bg-white/[0.04] no-underline outline-none ring-1 ring-white/15 placeholder:text-neutral-600 auto-light:bg-black/[0.03] auto-light:ring-black/15 auto-light:placeholder:text-neutral-400',
        className,
      )}
    />
  );
};

/** One note or update; the person's own can be rewritten or deleted. */
const NoteRow = ({
  point,
  who,
  own,
  onSave,
  onDelete,
}: {
  point: ViewPoint;
  who?: ViewPerson;
  own: boolean;
  onSave: (text: string) => void;
  onDelete: () => void;
}) => {
  const [confirming, setConfirming] = useState(false);
  const meta = point.status ? POINT_STATUS[point.status] : null;
  const text = point.text?.trim() ?? '';
  return (
    <li className="group/note flex items-start gap-2.5">
      <UserAvatar
        src={who?.avatar}
        name={who?.name}
        size={24}
        className="mt-0.5"
      />
      <div className="min-w-0 flex-1">
        <div className="flex min-h-5 flex-wrap items-center gap-x-1.5 text-[11px] text-neutral-500">
          <span className="font-medium text-neutral-300 auto-light:text-neutral-700">
            {who?.name || 'Someone'}
          </span>
          {point.by !== 'person' && (
            <span>via {point.by === 'claude' ? 'Claude' : point.by}</span>
          )}
          <span className="tabular-nums">
            {dayjs(point.at).format('h:mm A')}
          </span>
          {meta && (
            <Pill tone={meta.tone} className="py-0 text-[10px]">
              {meta.label}
            </Pill>
          )}
          {own && (
            <span className="ml-auto flex items-center gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover/note:opacity-100 max-md:opacity-100">
              {confirming ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirming(false);
                      onDelete();
                    }}
                    className="rounded px-1.5 py-0.5 font-medium text-rose-300 hover:bg-rose-500/10 auto-light:text-rose-700"
                  >
                    Delete note
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirming(false)}
                    className="rounded px-1.5 py-0.5 hover:bg-white/[0.06] auto-light:hover:bg-black/[0.05]"
                  >
                    Keep
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  aria-label="Delete this note"
                  title="Delete this note"
                  onClick={() => setConfirming(true)}
                  className="flex size-5 items-center justify-center rounded text-neutral-500 hover:bg-white/[0.06] hover:text-rose-300 auto-light:hover:bg-black/[0.05] auto-light:hover:text-rose-700"
                >
                  <Icon name="delete" className="text-[14px]" />
                </button>
              )}
            </span>
          )}
        </div>
        {(text || own) && (
          <EditableText
            value={text}
            editable={own}
            multiline
            placeholder="What happened. Ctrl+Enter saves."
            onSave={onSave}
            className="-mx-1 mt-0.5 whitespace-pre-wrap break-words px-1 text-[13px] leading-5 text-neutral-100 auto-light:text-neutral-900"
          >
            {text ? (
              <Linked text={text} />
            ) : (
              <span className="text-neutral-500 opacity-0 group-hover/note:opacity-100 max-md:opacity-100">
                Add words to this update
              </span>
            )}
          </EditableText>
        )}
      </div>
    </li>
  );
};

export const TaskDialog = ({
  taskId,
  onClose,
  onChanged,
}: {
  /** The task to show; null keeps the dialog shut. */
  taskId: string | null;
  onClose: () => void;
  /** After the task or its notes changed here, so the page can refresh. */
  onChanged?: () => void;
}) => {
  const myId = useAppSelector((state) => state.auth.user?.id);
  const [view, setView] = useState<TaskView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [allUpdates, setAllUpdates] = useState(false);
  const [places, setPlaces] = useState<{
    companies: NavCompany[];
    projects: NavProject[];
  } | null>(null);
  const [members, setMembers] = useState<Member[] | null>(null);

  const load = useCallback(async (id: string, quiet = false) => {
    if (!quiet) setLoading(true);
    setError(null);
    try {
      const res = await PortalSdk.getData(`/api/tasks/${id}`, null);
      setView(res?.data ?? null);
    } catch (e: any) {
      setError(errorText(e, 'Could not open this task. Try again.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setView(null);
    setNote('');
    setAllUpdates(false);
    setMembers(null);
    if (taskId) void load(taskId);
  }, [taskId, load]);

  /** Saves a change, then shows the task as the portal has it now. */
  const save = async (send: () => Promise<unknown>, failed: string) => {
    if (!view) return;
    setBusy(true);
    try {
      await send();
      await load(view.task.id, true);
      onChanged?.();
    } catch (e: any) {
      toast.error(errorText(e, failed));
    } finally {
      setBusy(false);
    }
  };
  const id = view?.task.id;
  // Any task they may edit: the project route (theirs, or as its editor).
  const patchTask = (body: Record<string, unknown>, failed: string) =>
    save(() => PortalSdk.patchData(`/api/tasks/${id}`, body), failed);
  // Their own: the day route, which knows statuses and places.
  const patchMine = (body: Record<string, unknown>, failed: string) =>
    save(() => PortalSdk.patchData(`/api/me/day/tasks/${id}`, body), failed);

  const personOf = (uid?: string | null): ViewPerson | undefined => {
    const known = view?.people.find((p) => p.id === uid);
    if (known) return known;
    const member = members?.find((m) => m.userId === uid)?.user;
    return member
      ? { id: member.id, name: member.name, avatar: member.avatar }
      : undefined;
  };
  const nameOf = (uid?: string | null) => personOf(uid)?.name || 'Someone';

  // Newest first, grouped by day. Bare status changes fold away unless asked.
  const notes = useMemo(() => {
    const points = [...(view?.points ?? [])].reverse();
    const withText = points.filter((p) => p.text?.trim());
    const shown = allUpdates ? points : withText;
    const days = new Map<string, ViewPoint[]>();
    for (const p of shown) days.set(p.date, [...(days.get(p.date) ?? []), p]);
    return {
      days: Array.from(days.entries()),
      noteCount: withText.length,
      hidden: points.length - withText.length,
      total: points.length,
    };
  }, [view, allUpdates]);

  const addNote = async () => {
    const text = note.trim();
    if (!text || !view || saving) return;
    setSaving(true);
    try {
      await PortalSdk.postData('/api/me/day/points', {
        taskId: view.task.id,
        text,
        date: dayjs().format('YYYY-MM-DD'),
      });
      setNote('');
      await load(view.task.id, true);
      onChanged?.();
    } catch (e: any) {
      toast.error(errorText(e, 'Could not add the note.'));
    } finally {
      setSaving(false);
    }
  };

  const loadPlaces = () => {
    if (places) return;
    PortalSdk.getData('/api/projects/nav', null)
      .then((res) =>
        setPlaces({
          companies: res?.data?.companies ?? [],
          projects: res?.data?.projects ?? [],
        }),
      )
      .catch((e) => toast.error(errorText(e, 'Could not load projects.')));
  };
  const loadMembers = () => {
    if (members || !view?.task.companyId) return;
    membersOf(view.task.companyId)
      .then(setMembers)
      .catch((e) => toast.error(errorText(e, 'Could not load people.')));
  };

  const task = view?.task;
  const move = task ? moveOf(task) : null;
  const locked = !!view?.locked;
  // The task itself changes for whoever may edit it, while it is open.
  const editable = !!view?.canEdit && !locked;
  const mineOpen = !!view?.mine && !locked;
  const goals = view?.project?.goals ?? [];
  const goal = task?.goalId ? goals.find((g) => g.id === task.goalId) : null;
  const assignees = task?.assigneeIds ?? [];
  const forIds = task
    ? Array.from(
        new Set(
          [task.ownerId, ...assignees].filter((uid): uid is string => !!uid),
        ),
      )
    : [];
  // Personal tasks and tasks in no project stay their person's alone.
  const canPeople =
    editable && !!task?.projectId && !!task?.companyId && !view?.personal;
  const today = dayjs().format('YYYY-MM-DD');
  const due = task?.dueDate ? String(task.dueDate).slice(0, 10) : null;
  const late = !!due && task?.status !== 'DONE' && due < today;
  const description = task?.meeting ? '' : (task?.description ?? '').trim();
  const meetingDetails =
    !!task?.meeting && hasDetails(task as unknown as DayTask);

  const companyRank = (companyId: string) =>
    places?.companies.findIndex((c) => c.id === companyId) ?? 0;
  const projectItems: PickItem[] = places
    ? [...places.projects]
        .sort((a, b) => companyRank(a.companyId) - companyRank(b.companyId))
        .map((p) => {
          const company = places.companies.find((c) => c.id === p.companyId);
          return {
            key: p.id,
            label: p.name,
            group: company?.name ?? '',
            leading: <ProjectMark project={p} size={18} />,
            selected: p.id === view?.project?.id,
            onPick: () =>
              p.id !== view?.project?.id &&
              patchMine(
                {
                  place: company?.isPersonal
                    ? { personal: true }
                    : { projectId: p.id },
                },
                'Could not move the task.',
              ),
          };
        })
    : [];

  const peopleItems: PickItem[] = (members ?? [])
    .filter((m) => m.user && !forIds.includes(m.userId))
    .map((m) => ({
      key: m.userId,
      label: m.user?.name?.trim() || m.user?.username || 'Someone',
      hint: m.user?.positionTitle ?? m.title ?? undefined,
      leading: (
        <UserAvatar src={m.user?.avatar} name={m.user?.name} size={20} />
      ),
      onPick: () =>
        patchTask(
          { assigneeIds: [...assignees, m.userId] },
          'Could not add them.',
        ),
    }))
    .sort((a, b) => a.label.localeCompare(b.label));

  const goalItems: PickItem[] = [
    ...goals.map((g) => ({
      key: g.id,
      label: g.title,
      hint: g.kind === 'target' ? 'Target' : undefined,
      leading: (
        <Icon
          name="star"
          className="text-[15px] text-amber-300 auto-light:text-amber-600"
        />
      ),
      selected: g.id === goal?.id,
      onPick: () =>
        g.id !== goal?.id &&
        patchTask(
          { goalId: g.id, goalPartId: null },
          'Could not change its goal.',
        ),
    })),
    ...(goal
      ? [
          {
            key: 'none',
            label: 'No goal',
            leading: (
              <Icon name="block" className="text-[15px] text-neutral-500" />
            ),
            onPick: () =>
              patchTask(
                { goalId: null, goalPartId: null },
                'Could not take it off the goal.',
              ),
          },
        ]
      : []),
  ];

  return (
    <Dialog.Root open={!!taskId} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[1490] bg-black/50 backdrop-blur-[1px]" />
        <Dialog.Content
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => e.preventDefault()}
          className="auto-theme fixed left-1/2 top-1/2 z-[1500] flex max-h-[min(88vh,820px)] w-[min(600px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border border-white/10 bg-neutral-950 text-neutral-200 shadow-2xl shadow-black/60 focus:outline-none auto-light:border-black/10 auto-light:bg-white auto-light:text-neutral-800 auto-light:shadow-black/10"
        >
          {/* Top: the project and the status, and a way out. */}
          <div className="flex items-center gap-2 border-b border-white/[0.07] px-4 py-3 auto-light:border-black/10">
            <PickMenu
              title="Move to project"
              disabled={!mineOpen}
              loading={!places}
              onOpen={loadPlaces}
              items={projectItems}
              empty="No projects to move it to."
              trigger={
                <button
                  type="button"
                  disabled={!mineOpen}
                  title={mineOpen ? 'Move it to another project' : undefined}
                  className={cn(
                    '-ml-1.5 flex min-w-0 items-center gap-2 rounded-lg px-1.5 py-1 text-[13px] font-medium text-neutral-300 auto-light:text-neutral-700',
                    mineOpen &&
                      'hover:bg-white/[0.06] auto-light:hover:bg-black/[0.05]',
                  )}
                >
                  {view?.project ? (
                    <>
                      <ProjectMark project={view.project} />
                      <span className="truncate">{view.project.name}</span>
                    </>
                  ) : (
                    <span className="text-neutral-500">
                      {view ? 'No project' : 'Task'}
                    </span>
                  )}
                  {mineOpen && (
                    <Icon
                      name="expand_more"
                      className="text-[16px] text-neutral-500"
                    />
                  )}
                </button>
              }
            />
            {move && (
              <PickMenu
                title="Status"
                disabled={!view?.mine}
                items={MOVES.map((m) => ({
                  key: m.key,
                  label: m.label,
                  hint: m.hint,
                  leading: (
                    <StatusIcon
                      status={iconOf(m.key)}
                      className="text-[16px]"
                    />
                  ),
                  selected: m.key === move,
                  onPick: () =>
                    m.key !== move &&
                    patchMine(
                      { status: m.key },
                      'Could not change the status.',
                    ),
                }))}
                trigger={
                  <button
                    type="button"
                    disabled={!view?.mine}
                    title={view?.mine ? 'Change the status' : undefined}
                    className="rounded-full"
                  >
                    <Pill tone={toneOf(move)}>
                      {MOVES.find((m) => m.key === move)?.label}
                      {view?.mine && (
                        <Icon
                          name="expand_more"
                          className="-mr-1 text-[14px]"
                        />
                      )}
                    </Pill>
                  </button>
                }
              />
            )}
            {view && !view.canEdit && (
              <Pill tone="neutral" icon="visibility">
                View only
              </Pill>
            )}
            {busy && <Spin className="size-3.5 text-neutral-500" />}
            <Dialog.Close
              aria-label="Close"
              className="ml-auto flex size-8 items-center justify-center rounded-lg text-neutral-500 hover:bg-white/[0.06] hover:text-neutral-200 auto-light:hover:bg-black/[0.06] auto-light:hover:text-neutral-800"
            >
              <Icon name="close" className="text-[18px]" />
            </Dialog.Close>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 pt-4">
            {loading && !view && (
              <div className="flex items-center gap-2 py-10 text-sm text-neutral-500">
                <Spin /> Opening the task…
              </div>
            )}
            {error && !view && (
              <div className="py-8 text-sm text-neutral-400">
                <p>{error}</p>
                {taskId && (
                  <button
                    type="button"
                    onClick={() => void load(taskId)}
                    className="mt-3 rounded-lg border border-white/10 px-3 py-1.5 text-xs hover:bg-white/[0.06] auto-light:border-black/10 auto-light:hover:bg-black/[0.04]"
                  >
                    Try again
                  </button>
                )}
              </div>
            )}
            {!view && <Dialog.Title className="sr-only">Task</Dialog.Title>}

            {task && view && move && (
              <>
                {locked && view.canEdit && (
                  <p className="mb-3 flex items-center gap-1.5 rounded-lg bg-white/[0.04] px-2.5 py-1.5 text-xs text-neutral-400 auto-light:bg-black/[0.03] auto-light:text-neutral-500">
                    <Icon name="lock" className="text-[14px]" />
                    {view.mine
                      ? 'Closed tasks are locked. Change its status to open it again.'
                      : 'Closed tasks are locked. Only its person can open it again.'}
                  </p>
                )}

                <Dialog.Title asChild>
                  <div>
                    <EditableText
                      value={task.title}
                      editable={editable}
                      onSave={(title) =>
                        title
                          ? patchTask({ title }, 'Could not rename the task.')
                          : toast.error('A task needs a name.')
                      }
                      className={cn(
                        '-mx-1.5 whitespace-pre-wrap break-words px-1.5 py-0.5 text-xl font-semibold leading-7 text-white auto-light:text-neutral-950',
                        task.status === 'DONE' &&
                          'text-neutral-400 line-through decoration-neutral-600 auto-light:text-neutral-500',
                      )}
                    />
                  </div>
                </Dialog.Title>

                {/* The days and the rest, each changed where it is. */}
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-neutral-400 auto-light:text-neutral-500">
                  {editable ? (
                    <DatePopover
                      value={task.forDate ?? null}
                      onPick={(date) =>
                        patchTask(
                          { forDate: date },
                          'Could not change its day.',
                        )
                      }
                      clearable
                      align="start"
                      className={LAYER}
                      trigger={
                        <button type="button" className={chip(true)}>
                          <Icon name="event" className="text-[14px]" />
                          {task.forDate
                            ? `Planned for ${dayText(task.forDate)}`
                            : 'Plan a day'}
                        </button>
                      }
                    />
                  ) : (
                    <span className={chip(false)}>
                      <Icon name="event" className="text-[14px]" />
                      {task.forDate
                        ? `Planned for ${dayText(task.forDate)}`
                        : 'No day yet'}
                    </span>
                  )}
                  {editable ? (
                    <DatePopover
                      value={due}
                      onPick={(date) =>
                        patchTask(
                          { dueDate: date },
                          'Could not change the due date.',
                        )
                      }
                      clearable
                      align="start"
                      className={LAYER}
                      trigger={
                        due ? (
                          <button
                            type="button"
                            className={chip(
                              true,
                              late &&
                                'text-amber-300 auto-light:text-amber-700',
                            )}
                          >
                            <Icon name="flag" className="text-[14px]" />
                            Due {dayText(due)}
                          </button>
                        ) : (
                          <button type="button" className={addChip}>
                            <Icon name="add" className="text-[13px]" />
                            Due date
                          </button>
                        )
                      }
                    />
                  ) : (
                    due && (
                      <span
                        className={chip(
                          false,
                          late && 'text-amber-300 auto-light:text-amber-700',
                        )}
                      >
                        <Icon name="flag" className="text-[14px]" />
                        Due {dayText(due)}
                      </span>
                    )
                  )}
                  {task.status === 'DONE' && task.completedAt && (
                    <span className={chip(false)}>
                      <Icon name="check_circle" className="text-[14px]" />
                      Done {dayText(task.completedAt)}
                      {task.completedByIds?.length
                        ? ` by ${task.completedByIds.map(nameOf).join(', ')}`
                        : ''}
                    </span>
                  )}
                  {editable ? (
                    <button
                      type="button"
                      onClick={() =>
                        patchTask(
                          { size: task.size === 'MAJOR' ? 'MINOR' : 'MAJOR' },
                          'Could not change its size.',
                        )
                      }
                      title={
                        task.size === 'MAJOR'
                          ? 'Make it a minor task'
                          : 'Make it a major task'
                      }
                      className={task.size === 'MAJOR' ? chip(true) : addChip}
                    >
                      <Icon
                        name={task.size === 'MAJOR' ? 'bolt' : 'add'}
                        className="text-[13px]"
                      />
                      {task.size === 'MAJOR' ? 'Major task' : 'Major'}
                    </button>
                  ) : (
                    task.size === 'MAJOR' && (
                      <span className={chip(false)}>
                        <Icon name="bolt" className="text-[14px]" />
                        Major task
                      </span>
                    )
                  )}
                  {task.madeBy === 'meet' ? (
                    <span className={chip(false)}>
                      <Icon name="videocam" className="text-[14px]" />
                      From a meeting
                    </span>
                  ) : task.madeBy && task.madeBy !== 'person' ? (
                    <span className={chip(false)}>
                      <Icon name="smart_toy" className="text-[14px]" />
                      Made by Claude
                    </span>
                  ) : null}
                  {task.createdAt && (
                    <span className={chip(false)}>
                      <Icon name="schedule" className="text-[14px]" />
                      Added {dayText(task.createdAt)}
                    </span>
                  )}
                </div>

                {/* Who it is for. */}
                {(forIds.length > 0 || canPeople) && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
                      For
                    </span>
                    {forIds.map((uid) => {
                      const p = personOf(uid);
                      const removable =
                        canPeople &&
                        uid !== task.ownerId &&
                        assignees.includes(uid);
                      return (
                        <span
                          key={uid}
                          className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.03] py-0.5 pl-0.5 pr-2.5 text-xs auto-light:border-black/[0.08] auto-light:bg-black/[0.02]"
                        >
                          <UserAvatar
                            src={p?.avatar}
                            name={p?.name}
                            size={20}
                          />
                          {p?.name || 'Someone'}
                          {removable && (
                            <button
                              type="button"
                              aria-label={`Take ${p?.name || 'them'} off it`}
                              title="Take them off it"
                              onClick={() =>
                                patchTask(
                                  {
                                    assigneeIds: assignees.filter(
                                      (a) => a !== uid,
                                    ),
                                  },
                                  'Could not take them off.',
                                )
                              }
                              className="-mr-1.5 flex size-4 items-center justify-center rounded-full text-neutral-500 hover:bg-white/10 hover:text-neutral-200 auto-light:hover:bg-black/10 auto-light:hover:text-neutral-800"
                            >
                              <Icon name="close" className="text-[12px]" />
                            </button>
                          )}
                        </span>
                      );
                    })}
                    {canPeople && (
                      <PickMenu
                        title="Add a person"
                        loading={!members}
                        onOpen={loadMembers}
                        items={peopleItems}
                        empty="Everyone is on it already."
                        trigger={
                          <button
                            type="button"
                            className={cn(addChip, 'text-xs')}
                          >
                            <Icon name="person_add" className="text-[13px]" />
                            Add
                          </button>
                        }
                      />
                    )}
                  </div>
                )}

                {/* Its goal. */}
                {(goal || (editable && goals.length > 0)) && (
                  <div className="mt-3">
                    <PickMenu
                      title="Goal"
                      disabled={!editable}
                      items={goalItems}
                      trigger={
                        goal ? (
                          <button
                            type="button"
                            disabled={!editable}
                            className={cn(
                              'inline-flex items-center gap-1.5 rounded-lg bg-amber-400/10 px-2.5 py-1 text-xs text-amber-200 auto-light:text-amber-800',
                              editable && 'hover:bg-amber-400/15',
                            )}
                          >
                            <Icon name="star" filled className="text-[14px]" />
                            {goal.kind === 'target'
                              ? 'Counts toward'
                              : 'Part of'}{' '}
                            <span className="font-semibold">{goal.title}</span>
                            {editable && (
                              <Icon
                                name="expand_more"
                                className="-mr-1 text-[14px]"
                              />
                            )}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className={cn(addChip, 'text-xs')}
                          >
                            <Icon name="star" className="text-[13px]" />
                            Add to a goal
                          </button>
                        )
                      }
                    />
                  </div>
                )}

                {/* A meeting's own details. */}
                {meetingDetails && (
                  <div className="mt-4 rounded-xl border border-white/[0.07] bg-white/[0.02] p-1 auto-light:border-black/[0.08] auto-light:bg-black/[0.015]">
                    <TaskDetails task={task as unknown as DayTask} />
                  </div>
                )}

                {/* How to do it: written, or added here. */}
                {!task.meeting && (description || editable) && (
                  <div className="mt-4">
                    <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
                      How to do it
                    </p>
                    <EditableText
                      value={description}
                      editable={editable}
                      multiline
                      placeholder="What it is and how to do it. Ctrl+Enter saves."
                      onSave={(text) =>
                        patchTask(
                          { description: text || null },
                          'Could not save the details.',
                        )
                      }
                      className="-mx-1.5 whitespace-pre-wrap break-words px-1.5 py-1 text-[13px] leading-5 text-neutral-200 auto-light:text-neutral-800"
                    >
                      {description ? (
                        <Linked text={description} />
                      ) : (
                        <span className="inline-flex items-center gap-1 text-neutral-500">
                          <Icon name="add" className="text-[14px]" />
                          Add details
                        </span>
                      )}
                    </EditableText>
                  </div>
                )}

                {/* The notes and updates under the task, newest first. */}
                <div className="mt-5 flex items-center gap-2">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                    Notes
                  </h3>
                  {notes.noteCount > 0 && (
                    <span className="text-[11px] tabular-nums text-neutral-500">
                      {notes.noteCount}
                    </span>
                  )}
                  {notes.hidden > 0 && (
                    <button
                      type="button"
                      onClick={() => setAllUpdates((v) => !v)}
                      className="ml-auto text-[11px] text-neutral-500 hover:text-neutral-200 auto-light:hover:text-neutral-800"
                    >
                      {allUpdates
                        ? 'Notes only'
                        : `Show status changes too (${notes.hidden})`}
                    </button>
                  )}
                </div>

                {mineOpen && (
                  <div className="mt-2 flex items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.02] px-3 py-2 focus-within:border-white/20 auto-light:border-black/10 auto-light:bg-black/[0.015] auto-light:focus-within:border-black/25">
                    <Icon
                      name="edit_note"
                      className="text-[18px] text-neutral-500"
                    />
                    <input
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          void addNote();
                        }
                      }}
                      placeholder="Add a note on what happened"
                      className="min-w-0 flex-1 bg-transparent text-sm text-neutral-100 placeholder:text-neutral-600 focus:outline-none auto-light:text-neutral-900 auto-light:placeholder:text-neutral-400"
                    />
                    {saving ? (
                      <Spin />
                    ) : (
                      note.trim() && (
                        <button
                          type="button"
                          onClick={() => void addNote()}
                          className="rounded-md bg-white/10 px-2 py-0.5 text-xs font-medium hover:bg-white/15 auto-light:bg-black/[0.06] auto-light:hover:bg-black/10"
                        >
                          Add
                        </button>
                      )
                    )}
                  </div>
                )}

                {notes.days.length === 0 ? (
                  <p className="mt-3 text-sm text-neutral-500">
                    {notes.total
                      ? 'No notes yet, only status changes.'
                      : 'Nothing logged on this task yet.'}
                  </p>
                ) : (
                  <div className="mt-3 flex flex-col gap-4">
                    {notes.days.map(([date, points]) => (
                      <div key={date}>
                        <p className="mb-1.5 text-[11px] font-medium text-neutral-500">
                          {dayText(date)}
                        </p>
                        <ol className="flex flex-col gap-2.5">
                          {points.map((p) => (
                            <NoteRow
                              key={p.id}
                              point={p}
                              who={personOf(p.userId)}
                              // Their own notes, while the task is open.
                              own={!locked && !!myId && p.userId === myId}
                              onSave={(text) =>
                                save(
                                  () =>
                                    PortalSdk.patchData(
                                      `/api/me/day/points/${p.id}`,
                                      { text },
                                    ),
                                  'Could not change the note.',
                                )
                              }
                              onDelete={() =>
                                save(
                                  () =>
                                    PortalSdk.deleteData(
                                      `/api/me/day/points/${p.id}`,
                                      {},
                                    ),
                                  'Could not delete the note.',
                                )
                              }
                            />
                          ))}
                        </ol>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
