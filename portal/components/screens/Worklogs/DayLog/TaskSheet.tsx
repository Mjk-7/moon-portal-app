'use client';

import * as Popover from '@radix-ui/react-popover';
import dayjs from 'dayjs';
import type { ReactNode } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import type { PointStatus } from '@/lib/worklogs/timeline';
import { POINT_STATUSES } from '@/lib/worklogs/timeline';
import { useAppSelector } from '@/utils/redux/store';

import { Icon } from '../../Admin/shared/AdminUI';
import { TaskDialog } from '../TaskDialog';
import { DatePopover, quickDays, shortDay } from './DatePopover';
import { GoalLink, goalOfTask } from './GoalLink';
import type { PickerOption } from './Picker';
import { Picker } from './Picker';
import type { TaskRowStatus } from './sheetParts';
import {
  LineInput,
  movedOn,
  PERSONAL_ID,
  PlaceChip,
  placeInput,
  placeOf,
  placeOptions,
  readablePoints,
  rowIcon,
  rowStatus,
  StateDot,
  statusForKey,
  StatusIcon,
} from './sheetParts';
import { isSlash, SlashMenu, useSlash } from './SlashPicker';
import type { ActionTask, TaskAction } from './TaskActions';
import { ActionsMenu, canAssign, TaskActionDialogs } from './TaskActions';
import { hasDetails, MeetingTime, TaskInfo } from './TaskInfo';
import type { Day, DayPoint, DayTask, PlaceInput, TaskMove } from './useDay';

/*
 * The day's tasks on one sheet, written like the steps of a plan: Enter
 * adds the next task, Backspace on an empty one takes it out, the arrows
 * move between them. A task's details (where it is, its history and the
 * work points under it, Claude's too) open with the chevron on its right;
 * the open button beside it (or Ctrl/Cmd+O in its words) shows everything
 * about it, notes included, in a dialog (TaskDialog).
 */

// Not done is no longer offered: Failed took its place. Old points keep it.
const STATUS_KEYS = (Object.keys(POINT_STATUSES) as PointStatus[]).filter(
  (s) => s !== 'not_done',
);

export const isOpen = (t: DayTask) =>
  !['DONE', 'ARCHIVED', 'IGNORED'].includes(t.status);

/** Move to: a later day, from the task's menu. */
const MoveToMenu = ({
  current,
  onPlan,
  className,
}: {
  current?: string | null;
  onPlan: (date: string) => void;
  className: string;
}) => {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          onMouseEnter={() => setOpen(true)}
          className={cn(
            className,
            open && 'bg-white/[0.06] auto-light:bg-black/[0.06]',
          )}
        >
          <Icon
            name="event_upcoming"
            className="text-[16px] text-neutral-400 auto-light:text-neutral-500"
          />
          <span className="flex-1">Move to</span>
          <Icon name="chevron_right" className="text-[16px] text-neutral-500" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="right"
          align="start"
          sideOffset={6}
          collisionPadding={12}
          onMouseLeave={() => setOpen(false)}
          className="auto-theme z-[1310] w-52 rounded-xl border border-white/10 bg-neutral-900 p-1 text-sm text-neutral-200 shadow-2xl shadow-black/50 auto-light:border-black/10 auto-light:bg-white auto-light:text-neutral-800 auto-light:shadow-black/10"
        >
          {quickDays().map((o) => (
            <button
              key={o.label}
              type="button"
              disabled={o.date === current}
              onClick={() => {
                setOpen(false);
                onPlan(o.date);
              }}
              className={cn(className, 'disabled:opacity-40')}
            >
              <span className="flex-1">{o.label}</span>
              <span className="text-xs tabular-nums text-neutral-500">
                {dayjs(o.date).format('ddd D MMM')}
              </span>
            </button>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
};

/** A red star: the goal this task was for missed its day. */
const MissedStar = ({
  missed,
}: {
  missed: NonNullable<DayTask['goalMissed']>;
}) => (
  <span
    title={`Goal missed on ${dayjs(missed.day).format('ddd D MMM')}${
      missed.movedTo
        ? '; moved on to another day'
        : missed.mergedInto
          ? '; merged into a later task'
          : ''
    }`}
    className="pointer-events-auto ml-1.5 inline-flex cursor-help align-[-2px]"
  >
    <Icon name="star" filled className="text-[14px] text-rose-400" />
  </span>
);

/**
 * A task's menu: its status, moving it to a later day, linking it to a
 * goal, archiving, and taking it out.
 */
const RowMenu = ({
  status,
  forDate,
  onMove,
  onPlan,
  onRemove,
  goalLinked,
  onLinkGoal,
}: {
  status: TaskRowStatus;
  forDate?: string | null;
  onMove: (to: TaskMove) => void;
  onPlan?: (date: string) => void;
  onRemove?: () => void;
  /** Whether it counts towards a goal already. */
  goalLinked?: boolean;
  /** Opens the list of goals to link it to. */
  onLinkGoal?: () => void;
}) => {
  const [open, setOpen] = useState(false);
  const item =
    'flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-white/[0.06] auto-light:hover:bg-black/[0.06]';
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label="Task options"
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-neutral-500 opacity-0 transition-opacity hover:bg-white/[0.06] hover:text-neutral-200 focus:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100 auto-light:hover:bg-black/[0.06] auto-light:hover:text-neutral-800 max-md:opacity-100"
        >
          <Icon name="more_horiz" className="text-[18px]" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={4}
          collisionPadding={12}
          className="auto-theme z-[1300] w-56 rounded-xl border border-white/10 bg-neutral-900 p-1 text-sm text-neutral-200 shadow-2xl shadow-black/50 auto-light:border-black/10 auto-light:bg-white auto-light:text-neutral-800 auto-light:shadow-black/10"
        >
          <p className="px-2.5 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
            Status
          </p>
          <button
            type="button"
            onClick={() => {
              onMove('todo');
              setOpen(false);
            }}
            className={cn(
              item,
              !status && 'bg-white/[0.06] auto-light:bg-black/[0.06]',
            )}
          >
            <StatusIcon status={null} className="text-[16px]" />
            To do
          </button>
          {STATUS_KEYS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => {
                onMove(s);
                setOpen(false);
              }}
              className={cn(
                item,
                status === s && 'bg-white/[0.06] auto-light:bg-black/[0.06]',
              )}
            >
              <StatusIcon status={s} className="text-[16px]" />
              {POINT_STATUSES[s].label}
            </button>
          ))}
          <div className="my-1 border-t border-white/[0.07] auto-light:border-black/10" />
          {onPlan && (
            <MoveToMenu
              current={forDate}
              className={item}
              onPlan={(date) => {
                setOpen(false);
                onPlan(date);
              }}
            />
          )}
          {onLinkGoal && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                // After the menu closes, so the goal list keeps the focus.
                setTimeout(onLinkGoal, 0);
              }}
              className={item}
            >
              <Icon
                name="star"
                className="text-[16px] text-neutral-400 auto-light:text-neutral-500"
              />
              {goalLinked ? 'Link to another goal' : 'Link to a goal'}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              onMove('archived');
              setOpen(false);
            }}
            className={item}
          >
            <Icon
              name="inventory_2"
              className="text-[16px] text-neutral-400 auto-light:text-neutral-500"
            />
            Archive
          </button>
          {onRemove && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onRemove();
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-rose-300 hover:bg-rose-500/10 auto-light:text-rose-700"
            >
              <Icon name="delete" className="text-[16px]" />
              Take it out
            </button>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
};

/** One work point in a task's history: the person's own carry their icon. */
const PointRow = ({
  point,
  moveOptions,
  onMove,
  onDelete,
}: {
  point: DayPoint;
  moveOptions: PickerOption[];
  onMove?: (option: PickerOption) => void;
  /** Only for the person's own points. */
  onDelete?: () => void;
}) => {
  const mine = point.by === 'person';
  return (
    <li className="group/point flex items-start gap-2 py-0.5 text-[13px] leading-5">
      {mine ? (
        <span
          title="You did this"
          className="mt-[3px] flex size-4 shrink-0 items-center justify-center rounded-full bg-sky-400/15 text-sky-300 auto-light:text-sky-700"
        >
          <Icon name="person" filled className="text-[11px]" />
        </span>
      ) : point.status ? (
        <StatusIcon status={point.status} className="mt-[3px] text-[14px]" />
      ) : (
        <span className="mx-1.5 mt-[9px] size-1 shrink-0 rounded-full bg-neutral-600 auto-light:bg-neutral-400" />
      )}
      <span className="min-w-0 flex-1 text-neutral-300 auto-light:text-neutral-700">
        {point.text ||
          (point.status ? POINT_STATUSES[point.status].label : 'Updated')}
      </span>
      {onMove && moveOptions.length > 0 && (
        <Picker
          options={moveOptions}
          onPick={onMove}
          placeholder="Move it under another task…"
          empty="No tasks match"
          align="end"
          trigger={
            <button
              type="button"
              title="Move it under another task"
              className="shrink-0 rounded px-1 text-neutral-600 opacity-0 hover:text-neutral-300 focus:opacity-100 group-hover/point:opacity-100 auto-light:text-neutral-400 auto-light:hover:text-neutral-700 max-md:opacity-100"
            >
              <Icon name="swap_vert" className="text-[14px]" />
            </button>
          }
        />
      )}
      {onDelete && (
        <button
          type="button"
          title="Delete this point"
          aria-label="Delete this point"
          onClick={() => {
            if (
              window.confirm('Delete this work point? This cannot be undone.')
            )
              onDelete();
          }}
          className="shrink-0 rounded px-1 text-neutral-600 opacity-0 hover:text-rose-400 focus:opacity-100 group-hover/point:opacity-100 auto-light:text-neutral-400 auto-light:hover:text-rose-600 max-md:opacity-100"
        >
          <Icon name="delete" className="text-[14px]" />
        </button>
      )}
    </li>
  );
};

const span = (from: dayjs.Dayjs, to: dayjs.Dayjs) => {
  const minutes = Math.max(0, to.diff(from, 'minute'));
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24)
    return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days}d ${hours % 24}h` : `${days}d`;
};

/**
 * How long a task has run: when it started on the left, when it ended (or
 * now) on the right, and the time between on the bar.
 */
const TimeSpan = ({ task, points }: { task: DayTask; points: DayPoint[] }) => {
  const finished = task.status === 'DONE' && !!task.completedAt;
  // A task not started yet has no span to show.
  const startIso =
    task.startedAt ?? points[0]?.at ?? (finished ? task.createdAt : null);
  if (!startIso) return null;
  const start = dayjs(startIso);
  const end = finished ? dayjs(task.completedAt) : dayjs();
  const sameDay = start.isSame(end, 'day');
  const label = (d: dayjs.Dayjs) =>
    sameDay ? d.format('HH:mm') : d.format('ddd HH:mm');
  return (
    <div className="mt-1.5 flex items-center gap-2 text-[11px] tabular-nums text-neutral-500">
      <span className="shrink-0">{label(start)}</span>
      <div className="relative flex h-4 min-w-0 flex-1 items-center">
        <span
          className={cn(
            'h-[2px] w-full rounded-full',
            finished
              ? 'bg-emerald-400/50 auto-light:bg-emerald-500/50'
              : 'bg-gradient-to-r from-amber-400/50 to-amber-400/10 auto-light:from-amber-500/60 auto-light:to-amber-500/10',
          )}
        />
        <span className="absolute left-1/2 -translate-x-1/2 rounded-full bg-neutral-950 px-1.5 text-neutral-400 auto-light:bg-white auto-light:text-neutral-600">
          {span(start, end)}
        </span>
      </div>
      <span className="shrink-0">{finished ? label(end) : 'now'}</span>
    </div>
  );
};

/** A task's details, under it when its chevron is open. */
const Details = ({
  task,
  day,
  points,
  editable,
  moveOptions,
  onAction,
}: {
  task: DayTask;
  day: Day;
  points: DayPoint[];
  editable: boolean;
  moveOptions: PickerOption[];
  /** Assign to or Add info, from the Actions button beside its day. */
  onAction?: (action: TaskAction) => void;
}) => {
  const [note, setNote] = useState('');
  // Bare statuses are hidden unless asked for, e.g. to delete a wrong one.
  const [allPoints, setAllPoints] = useState(false);
  const hidden = points.length - readablePoints(points).length;
  const myId = useAppSelector((state) => state.auth.user?.id);
  const place = placeOf(task, day.projects, day.companies);
  const options = placeOptions(day.projects, day.companies);
  const saved = !task.draft;
  const addNote = () => {
    const text = note.trim();
    if (!text) return;
    setNote('');
    day.addNote(task.id, text);
  };
  const facts: string[] = [];
  // An open task shows its day on the Plan for chip instead.
  if (
    task.forDate &&
    task.forDate !== day.date &&
    !(editable && saved && isOpen(task))
  )
    facts.push(`Planned for ${dayjs(task.forDate).format('ddd D MMM')}`);
  if (task.madeBy === 'meet') facts.push('From a meeting');
  else if (task.madeBy && task.madeBy !== 'person')
    facts.push('Made by Claude');
  if (task.size === 'MAJOR') facts.push('Major task');

  return (
    <div className="ml-[13px] mt-1 border-l border-white/[0.07] pb-2 pl-4 auto-light:border-black/10">
      <TimeSpan task={task} points={points} />
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-neutral-500">
        <PlaceChip
          place={place}
          options={editable && saved ? options : undefined}
          onPick={(o) => day.place(task.id, placeInput(o))}
        />
        {facts.map((f) => (
          <span key={f}>{f}</span>
        ))}
        {editable && saved && isOpen(task) && (
          <DatePopover
            value={task.forDate ?? null}
            clearable={false}
            align="start"
            onPick={(date) => date && day.planFor(task.id, date)}
            trigger={
              <button
                type="button"
                className="flex items-center gap-1 rounded px-1 hover:bg-white/[0.06] hover:text-neutral-300 auto-light:hover:bg-black/[0.06] auto-light:hover:text-neutral-700"
              >
                <Icon name="event" className="text-[13px]" />
                Plan for {task.forDate ? shortDay(task.forDate) : 'a day'}
              </button>
            }
          />
        )}
        {saved && onAction && (
          <ActionsMenu
            assignable={canAssign(task, (id) => isPersonalCompany(id, day))}
            onPick={onAction}
          />
        )}
      </div>
      {/* An open task always shows its points, even with work points
          turned off for the list: a note just added under it must show. */}
      {points.length > 0 && (
        <ul className="mt-1.5">
          {(allPoints ? points : readablePoints(points)).map((p) => (
            <PointRow
              key={p.id}
              point={p}
              moveOptions={moveOptions}
              onMove={
                editable ? (o) => day.movePoint(p.id, o.id.slice(5)) : undefined
              }
              onDelete={
                p.userId === myId ? () => day.deletePoint(p.id) : undefined
              }
            />
          ))}
          {hidden > 0 && (
            <li>
              <button
                type="button"
                onClick={() => setAllPoints((v) => !v)}
                className="mt-0.5 text-[11px] text-neutral-500 hover:text-neutral-300 auto-light:hover:text-neutral-700"
              >
                {allPoints ? 'Show fewer' : `Show all ${points.length} points`}
              </button>
            </li>
          )}
        </ul>
      )}
      {saved && (
        <div className="mt-1 flex items-center gap-2">
          <Icon
            name="subdirectory_arrow_right"
            className="text-[14px] text-neutral-600 auto-light:text-neutral-400"
          />
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && addNote()}
            placeholder="Add a note on what happened"
            className="flex-1 bg-transparent text-[13px] text-neutral-200 placeholder:text-neutral-600 focus:outline-none auto-light:text-neutral-800 auto-light:placeholder:text-neutral-400"
          />
        </div>
      )}
    </div>
  );
};

/** Whether a company is the person's Personal. */
const isPersonalCompany = (id: string | null | undefined, day: Day) =>
  id === PERSONAL_ID || day.companies.some((c) => c.id === id && c.isPersonal);

/** Finished tasks of one goal folded into a line past this many. */
const BUNDLE_MIN = 3;

const dayLabel = (d?: string | null) =>
  d ? dayjs(d).format('ddd D MMM') : null;

/** Finished goal tasks folded into one line: "Shorts per day ×5". */
const GoalBundle = ({
  tasks,
  open,
  onToggle,
  children,
}: {
  tasks: DayTask[];
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) => {
  const first = dayLabel(tasks[0]?.forDate);
  const last = dayLabel(tasks[tasks.length - 1]?.forDate);
  const title = (tasks[0]?.title ?? '').replace(/ \(\d+\/\d+\)$/, '');
  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="group flex w-full items-start gap-2.5 rounded-lg px-2 py-1 text-left transition-colors hover:bg-white/[0.03] auto-light:hover:bg-black/[0.03]"
      >
        <span className="flex size-6 shrink-0 items-center justify-center">
          <StatusIcon status="done" />
        </span>
        <span className="min-w-0 flex-1 text-sm font-medium leading-6 text-white auto-light:text-neutral-950">
          {title}
          <span className="ml-1.5 inline-block rounded bg-emerald-400/15 px-1 align-[1px] text-[10px] font-semibold tabular-nums leading-4 text-emerald-300 auto-light:text-emerald-700">
            ×{tasks.length}
          </span>
          {first && (
            <span className="ml-1.5 inline-block align-[1px] text-[11px] font-normal tabular-nums text-neutral-500 auto-light:text-neutral-400">
              for {first === last ? first : `${first} – ${last}`}
            </span>
          )}
        </span>
        <span className="flex size-7 shrink-0 items-center justify-center rounded-md text-neutral-500 group-hover:text-neutral-200 auto-light:group-hover:text-neutral-800">
          <Icon
            name="expand_more"
            className={cn(
              'text-[18px] transition-transform',
              open && 'rotate-180',
            )}
          />
        </span>
      </button>
      {open && (
        <div className="ml-4 border-l border-white/[0.06] pl-1 auto-light:border-black/[0.06]">
          {children}
        </div>
      )}
    </div>
  );
};

/** A part of the sheet: its tasks, under a heading, with a line to add one. */
export type SheetGroup = {
  key: string;
  title?: ReactNode;
  tasks: DayTask[];
  /** A line to add a task at the end, put in this place (or by its words). */
  add?: { place: PlaceInput | null; placeholder?: string } | null;
  /** Finished tasks: shown quieter. */
  quiet?: boolean;
  /** Finished tasks: struck through as well. */
  strike?: boolean;
  /** Claude's tasks, mixed in with the person's: a bot after each. */
  markClaude?: boolean;
  /** A box of its own (Plan mode's To do, Paused and Finished). */
  boxed?: boolean;
};

/** The box a day's sheet sits in, and each of Plan mode's parts. */
export const SHEET_BOX =
  'relative rounded-2xl border border-white/[0.07] bg-white/[0.02] p-2 auto-light:border-black/10 auto-light:bg-white';

/** A task Claude made. Meetings (made by Meet) are the person's own. */
export const madeByClaude = (t: Pick<DayTask, 'madeBy'>) =>
  !!t.madeBy && t.madeBy !== 'person' && t.madeBy !== 'meet';

/** After a task of Claude's mixed in with the person's: a small bot. */
const ClaudeMark = () => (
  <span
    title="Added by Claude"
    aria-label="Added by Claude"
    className="pointer-events-auto ml-1.5 inline-flex cursor-help align-[-2px]"
  >
    <Icon
      name="smart_toy"
      className="text-[14px] text-violet-300 auto-light:text-violet-600"
    />
  </span>
);

export const SheetHeading = ({ children }: { children: ReactNode }) => (
  <div className="flex items-center gap-1.5 px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
    {children}
  </div>
);

/** The line at the end of a group to write a new task on. */
const AddRow = ({
  day,
  place,
  placeholder,
}: {
  day: Day;
  place: PlaceInput | null;
  placeholder: string;
}) => {
  const [adding, setAdding] = useState('');
  const slash = useSlash(adding, () => setAdding(''));
  const addFromInput = () => {
    const text = adding.trim();
    // "/…" searches upcoming tasks; it isn't a task of its own.
    if (!text || isSlash(text)) return;
    const id = day.addDraft(null, place);
    day.editTitle(id, text);
    setAdding('');
  };
  return (
    <div className="relative flex items-center gap-2.5 rounded-lg px-2 py-1">
      <Icon
        name={slash.open ? 'search' : 'add'}
        className="text-[18px] text-neutral-600 auto-light:text-neutral-400"
      />
      <input
        value={adding}
        onChange={(e) => setAdding(e.target.value)}
        onKeyDown={(e) => {
          if (slash.onKey(e)) return;
          if (e.key === 'Enter') addFromInput();
        }}
        onBlur={() => (slash.open ? setAdding('') : addFromInput())}
        placeholder={
          slash.upcoming ? `${placeholder}, or / for upcoming` : placeholder
        }
        className="flex-1 bg-transparent text-sm font-medium text-neutral-100 placeholder:font-normal placeholder:text-neutral-600 focus:outline-none auto-light:text-neutral-900 auto-light:placeholder:text-neutral-400"
      />
      <SlashMenu slash={slash} />
    </div>
  );
};

/** After a task in no project: a question mark that says so. */
const UnplacedMark = () => (
  <Tooltip>
    <TooltipTrigger asChild>
      <span
        tabIndex={0}
        aria-label="Not linked to any project"
        className="pointer-events-auto ml-1.5 inline-flex size-4 cursor-help items-center justify-center rounded-full bg-white/[0.07] align-[1px] text-[10px] font-semibold leading-none text-neutral-400 auto-light:bg-black/[0.06] auto-light:text-neutral-500"
      >
        ?
      </span>
    </TooltipTrigger>
    <TooltipContent
      side="top"
      sideOffset={4}
      className="z-[1300] bg-neutral-800 text-neutral-100 [&_svg]:bg-neutral-800 [&_svg]:fill-neutral-800"
    >
      Not linked to any project
    </TooltipContent>
  </Tooltip>
);

/** Where a task's next line goes: where it is, when a person put it there. */
const placeAfter = (task: DayTask): PlaceInput | null =>
  task.placedBy === 'user' && task.projectId
    ? { projectId: task.projectId }
    : task.placedBy === 'user' && task.companyId
      ? { companyId: task.companyId }
      : task.placedBy === 'personal'
        ? { personal: true }
        : null;

export const TaskSheet = ({
  day,
  groups,
  editable,
  showPoints,
  onChanged,
  plain = false,
  onMoveRow,
  lead,
}: {
  day: Day;
  /** The parts of the sheet, in order, each with its tasks in order. */
  groups: SheetGroup[];
  editable: boolean;
  /** Work points: their count after each task, and the list under it. */
  showPoints: boolean;
  /** After a task was given to someone or its info written. */
  onChanged?: () => void;
  /**
   * Plan mode: each task is its check, its words and its menu only; no
   * marks, counts, details or chevron.
   */
  plain?: boolean;
  /** Cmd/Ctrl+Up or Down: moves a task one place up (-1) or down (1). */
  onMoveRow?: (id: string, by: -1 | 1) => void;
  /** Something before a task's words, e.g. its project in Plan mode. */
  lead?: (task: DayTask) => ReactNode;
}) => {
  const inputs = useRef(new Map<string, HTMLTextAreaElement>());
  // A task whose status was just changed from the keyboard: it may jump to
  // another part of the sheet (To do to Finished, say), so the cursor goes
  // with it and the next key still works on it.
  const follow = useRef<{ id: string; until: number } | null>(null);
  // The task an Actions dialog is open for.
  const [acting, setActing] = useState<{
    task: ActionTask;
    action: TaskAction;
  } | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  // The task shown in full in the task dialog.
  const [viewing, setViewing] = useState<string | null>(null);
  // The task whose goal popover is open, and whether it lists goals to pick.
  const [goalUi, setGoalUi] = useState<{
    id: string;
    picking: boolean;
  } | null>(null);

  const tasks = useMemo(() => groups.flatMap((g) => g.tasks), [groups]);
  // A new line whose words start with "/" searches upcoming tasks.
  const slashRow = tasks.find((t) => t.draft && isSlash(t.title)) ?? null;
  const slash = useSlash(slashRow?.title ?? '', () => {
    if (slashRow) day.editTitle(slashRow.id, '');
  });

  useEffect(() => {
    if (!focusId) return;
    const el = inputs.current.get(focusId);
    if (el) {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
      setFocusId(null);
    }
  }, [focusId, tasks]);

  const order = useMemo(() => tasks.map((t) => t.id), [tasks]);
  const pointsOf = (id: string) => day.points.filter((p) => p.taskId === id);

  const toggle = (id: string) =>
    setOpen((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const onKey = (
    e: React.KeyboardEvent<HTMLTextAreaElement>,
    task: DayTask,
    status: TaskRowStatus,
    group: SheetGroup,
  ) => {
    if (task.id === slashRow?.id && slash.onKey(e)) return;
    const el = e.currentTarget;
    // Cmd/Ctrl+O shows the whole task, notes included.
    if (
      (e.metaKey || e.ctrlKey) &&
      !e.altKey &&
      !e.shiftKey &&
      e.key.toLowerCase() === 'o' &&
      !task.draft
    ) {
      e.preventDefault();
      setViewing(task.id);
      return;
    }
    // Cmd/Ctrl+Up or Down moves the task itself, and the cursor goes with it.
    if (
      onMoveRow &&
      (e.metaKey || e.ctrlKey) &&
      !e.altKey &&
      !e.shiftKey &&
      (e.key === 'ArrowUp' || e.key === 'ArrowDown')
    ) {
      e.preventDefault();
      if (task.draft) return;
      onMoveRow(task.id, e.key === 'ArrowUp' ? -1 : 1);
      setFocusId(task.id);
      return;
    }
    const key = statusForKey(e);
    if (key) {
      e.preventDefault();
      follow.current = { id: task.id, until: Date.now() + 4000 };
      // Cmd/Ctrl+P goes back and forth between doing and paused.
      if (key === 'doing')
        day.move(task.id, status === 'doing' ? 'paused' : 'doing');
      else day.move(task.id, status === key ? 'todo' : key);
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      day.flush(task.id);
      // The next task goes in the group's place, or where this one was put
      // by hand.
      setFocusId(day.addDraft(task.id, group.add?.place ?? placeAfter(task)));
      return;
    }
    if (e.key === 'Backspace' && !task.title) {
      e.preventDefault();
      const index = order.indexOf(task.id);
      if (index > 0) setFocusId(order[index - 1]);
      day.remove(task.id);
      return;
    }
    if (e.key === 'ArrowUp' && el.selectionStart === 0) {
      const index = order.indexOf(task.id);
      if (index > 0) {
        e.preventDefault();
        setFocusId(order[index - 1]);
      }
    }
    if (e.key === 'ArrowDown' && el.selectionEnd === el.value.length) {
      const index = order.indexOf(task.id);
      if (index >= 0 && index < order.length - 1) {
        e.preventDefault();
        setFocusId(order[index + 1]);
      }
    }
  };

  /**
   * More than BUNDLE_MIN finished tasks of one goal (or part) on the sheet,
   * e.g. a week of "shorts per day" ticked at once, fold into one line
   * where the first of them was. Unfinished ones always stay as they are.
   */
  const bundle = (list: DayTask[]) => {
    const keyOf = (t: DayTask) =>
      t.goalId && !t.draft && rowStatus(t, day.points, day.date) === 'done'
        ? `goal:${t.goalId}:${t.goalPartId ?? ''}`
        : null;
    const sets = new Map<string, DayTask[]>();
    for (const t of list) {
      const k = keyOf(t);
      if (k) sets.set(k, [...(sets.get(k) ?? []), t]);
    }
    const out: (DayTask | { key: string; bundle: DayTask[] })[] = [];
    const placed = new Set<string>();
    for (const t of list) {
      const k = keyOf(t);
      const set = k ? sets.get(k)! : null;
      if (!k || !set || set.length <= BUNDLE_MIN) {
        out.push(t);
        continue;
      }
      if (placed.has(k)) continue;
      placed.add(k);
      out.push({
        key: `${k}:${day.date}`,
        bundle: set
          .slice()
          .sort((a, b) => (a.forDate ?? '').localeCompare(b.forDate ?? '')),
      });
    }
    return out;
  };

  const row = (task: DayTask, group: SheetGroup) => {
    const points = pointsOf(task.id);
    const status = rowStatus(task, day.points, day.date);
    const moved = movedOn(task, day.date, day.today);
    const shut =
      status === 'done' ||
      status === 'archived' ||
      status === 'failed' ||
      moved;
    const canEdit = editable && !moved;
    const expanded = open.has(task.id);
    const count = showPoints ? readablePoints(points).length : 0;
    const linked = !!goalOfTask(task, day.projects);
    const goalOpen = goalUi?.id === task.id;
    // Details open from the goal's star when it has one, else from an "i".
    const details = !task.draft && hasDetails(task);
    // In no project (and not kept personal on purpose).
    const unplaced =
      !task.draft && !task.projectId && task.placedBy !== 'personal';
    // In a mixed list, Claude's tasks carry a bot where the star would be.
    const bot = !!group.markClaude && !task.draft && madeByClaude(task);
    const moveOptions: PickerOption[] = tasks
      .filter((t) => t.id !== task.id && !t.draft && t.title.trim())
      .map((t) => ({
        id: `task:${t.id}`,
        label: t.title,
        hint: placeOf(t, day.projects, day.companies).name,
        group: 'Tasks on this day',
      }));
    return (
      <div
        key={task.rowKey ?? task.id}
        className="group/row group relative rounded-lg px-2 py-1 transition-colors focus-within:bg-white/[0.04] hover:bg-white/[0.03] auto-light:focus-within:bg-black/[0.04] auto-light:hover:bg-black/[0.03]"
      >
        {task.id === slashRow?.id && <SlashMenu slash={slash} />}
        <div className="flex items-start gap-2.5">
          <button
            type="button"
            disabled={!canEdit || (task.draft && !task.title.trim())}
            aria-label={status === 'done' ? 'Mark not done' : 'Mark done'}
            title={
              moved
                ? 'Moved on from this day. Change it on today or in Your tasks.'
                : 'Done (Ctrl+Space)'
            }
            onClick={() =>
              day.move(task.id, status === 'done' ? 'todo' : 'done')
            }
            className="mt-[3px] text-[18px] transition-transform active:scale-90"
          >
            {moved ? (
              <Icon
                name="arrow_circle_right"
                className="text-neutral-600 auto-light:text-neutral-400"
              />
            ) : (
              <StatusIcon status={rowIcon(status)} />
            )}
          </button>
          {lead?.(task)}
          <div className="grid min-w-0 flex-1">
            <LineInput
              value={task.title}
              disabled={!canEdit}
              inputRef={(el) => {
                if (!el) {
                  inputs.current.delete(task.id);
                  return;
                }
                inputs.current.set(task.id, el);
                // Its row moved to another part of the sheet and the old
                // input took the cursor with it: give it back.
                const f = follow.current;
                if (f && f.id === task.id && Date.now() < f.until) {
                  const active = document.activeElement;
                  if (!active || active === document.body) {
                    el.focus();
                    el.setSelectionRange(el.value.length, el.value.length);
                    follow.current = null;
                  }
                }
              }}
              onChange={(text) => day.editTitle(task.id, text)}
              onKeyDown={(e) => onKey(e, task, status, group)}
              onBlur={() => {
                // Left on purpose (not taken out with its old row): the
                // cursor no longer follows it.
                if (
                  follow.current?.id === task.id &&
                  inputs.current.get(task.id)?.isConnected
                )
                  follow.current = null;
                if (task.draft && isSlash(task.title))
                  day.editTitle(task.id, '');
                else day.flush(task.id);
              }}
              placeholder="What are you working on?"
              className={cn(
                '[grid-area:1/1]',
                'font-medium text-white auto-light:text-neutral-950',
                // Finished tasks stay where they were written, unstruck;
                // only the finished part of a sheet shows them quieter.
                shut &&
                  group.quiet &&
                  'text-neutral-400 auto-light:text-neutral-500',
                shut &&
                  group.strike &&
                  'line-through decoration-neutral-500/70 auto-light:decoration-neutral-400',
              )}
            />
            {plain &&
              !moved &&
              (status === 'doing' || status === 'waiting') && (
                // Plan mode keeps only the dot: under way or waiting.
                <span className="pointer-events-none whitespace-pre-wrap break-words text-sm font-medium leading-6 [grid-area:1/1]">
                  <span aria-hidden className="invisible">
                    {task.title}
                  </span>
                  <StateDot status={status} />
                </span>
              )}
            {!plain &&
              (count > 0 ||
                bot ||
                !!task.goalMissed ||
                linked ||
                unplaced ||
                goalOpen ||
                details ||
                (!moved && (status === 'doing' || status === 'waiting'))) && (
                // The dot, count and marks sit right after the words: the
                // words are laid out again unseen, so they land where they end.
                <span className="pointer-events-none whitespace-pre-wrap break-words text-sm font-medium leading-6 [grid-area:1/1]">
                  <span aria-hidden className="invisible">
                    {task.title}
                  </span>
                  {!moved && <StateDot status={status} />}
                  {task.meeting && (
                    <MeetingTime meeting={task.meeting} quiet={shut} />
                  )}
                  {count > 0 && (
                    <span
                      className={cn(
                        'ml-1.5 inline-block rounded px-1 align-[1px] text-[10px] font-medium tabular-nums leading-4',
                        shut
                          ? 'bg-white/[0.04] text-neutral-600 auto-light:bg-black/[0.04] auto-light:text-neutral-400'
                          : 'bg-white/[0.07] text-neutral-400 auto-light:bg-black/[0.06] auto-light:text-neutral-500',
                      )}
                    >
                      {count}
                    </span>
                  )}
                  {bot ? (
                    <ClaudeMark />
                  ) : task.goalMissed ? (
                    <MissedStar missed={task.goalMissed} />
                  ) : (
                    (linked || goalOpen) && (
                      <GoalLink
                        task={task}
                        day={day}
                        editable={canEdit}
                        open={goalOpen}
                        picking={!!goalUi?.picking}
                        onOpenChange={(o) =>
                          setGoalUi(o ? { id: task.id, picking: false } : null)
                        }
                        onPicking={(picking) =>
                          setGoalUi({ id: task.id, picking })
                        }
                      />
                    )
                  )}
                  {details &&
                    (bot || task.goalMissed || !(linked || goalOpen)) && (
                      <TaskInfo task={task} />
                    )}
                  {unplaced && <UnplacedMark />}
                  {task.goalId && task.forDate && task.forDate !== day.date && (
                    // A goal's task done on another day: say which day it was for.
                    <span className="ml-1.5 inline-block align-[1px] text-[11px] font-normal tabular-nums text-neutral-500 auto-light:text-neutral-400">
                      for {dayjs(task.forDate).format('ddd D MMM')}
                    </span>
                  )}
                </span>
              )}
          </div>
          {!task.draft && (
            <button
              type="button"
              aria-label="Open the task"
              title="Open the task: all its info and notes (Ctrl+O)"
              onClick={() => setViewing(task.id)}
              className="flex size-7 shrink-0 items-center justify-center rounded-md text-neutral-500 opacity-0 transition-opacity hover:bg-white/[0.06] hover:text-neutral-200 focus-visible:opacity-100 group-focus-within/row:opacity-100 group-hover/row:opacity-100 auto-light:hover:bg-black/[0.06] auto-light:hover:text-neutral-800 max-md:opacity-100"
            >
              <Icon name="open_in_full" className="text-[15px]" />
            </button>
          )}
          {canEdit && !task.draft && (
            <RowMenu
              status={status}
              forDate={task.forDate}
              onMove={(to) => day.move(task.id, to)}
              onPlan={
                isOpen(task) ? (date) => day.planFor(task.id, date) : undefined
              }
              onRemove={() => day.remove(task.id)}
              goalLinked={linked}
              onLinkGoal={() => setGoalUi({ id: task.id, picking: true })}
            />
          )}
          {!plain && (
            <button
              type="button"
              aria-label={expanded ? 'Hide details' : 'Show details'}
              aria-expanded={expanded}
              onClick={() => toggle(task.id)}
              disabled={task.draft}
              className="flex size-7 shrink-0 items-center justify-center rounded-md text-neutral-500 hover:bg-white/[0.06] hover:text-neutral-200 disabled:opacity-0 auto-light:hover:bg-black/[0.06] auto-light:hover:text-neutral-800"
            >
              <Icon
                name="expand_more"
                className={cn(
                  'text-[18px] transition-transform',
                  expanded && 'rotate-180',
                )}
              />
            </button>
          )}
        </div>
        {expanded && !plain && (
          <Details
            task={task}
            day={day}
            points={points}
            editable={canEdit}
            moveOptions={moveOptions}
            onAction={
              canEdit ? (action) => setActing({ task, action }) : undefined
            }
          />
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col">
      {groups.map((group) => (
        <div
          key={group.key}
          className={cn(group.boxed && SHEET_BOX, group.boxed && 'mb-3')}
        >
          {group.title && <SheetHeading>{group.title}</SheetHeading>}
          {bundle(group.tasks).map((item) =>
            'bundle' in item ? (
              <GoalBundle
                key={item.key}
                tasks={item.bundle}
                open={open.has(item.key)}
                onToggle={() => toggle(item.key)}
              >
                {item.bundle.map((task) => row(task, group))}
              </GoalBundle>
            ) : (
              row(item, group)
            ),
          )}
          {editable && group.add && (
            <AddRow
              day={day}
              place={group.add.place}
              placeholder={
                group.add.placeholder ??
                (tasks.length ? 'Add a task' : 'Write the first task')
              }
            />
          )}
        </div>
      ))}
      <TaskActionDialogs
        task={acting?.task ?? null}
        action={acting?.action ?? null}
        onClose={() => setActing(null)}
        onDone={() => (onChanged ? onChanged() : day.reload())}
      />
      <TaskDialog
        taskId={viewing}
        onClose={() => setViewing(null)}
        onChanged={() => day.reload()}
      />
    </div>
  );
};
