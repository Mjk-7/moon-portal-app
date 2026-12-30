'use client';

import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { toast } from 'sonner';

import {
  AGENT_META,
  type AgentRole,
  type AgentsPage,
  type AgentView,
  DAILY_EMAIL_LIMIT,
  isLive,
  MAX_AGENT_PEOPLE,
} from '@/lib/hiring/agents';
import { QUICK_ACTION_TEMPLATES } from '@/lib/hiring/emailTemplates';
import { cn } from '@/lib/utils';
import type {
  HiringAgentKey,
  HiringAgentResult,
  HiringAgentRunStatus,
  HiringAgentSchedule,
  HiringAgentVerdict,
} from '@/models/hiring';
import { APPLICATION_STAGE } from '@/models/hiring';
import { PortalSdk } from '@/utils/services/PortalSdk';

import { SkeletonRows } from '../shared/AdminUI';
import { errorText } from '../Workspace/shared';
import { AGENT_COLOR, AGENT_INK, AgentArt } from './AgentArt';
import {
  type ApplicationRow,
  type HiringSectionProps,
  STAGE_META,
} from './hiringMeta';

const LIVE_MS = 10_000;
const IDLE_MS = 60_000;

type Tab = 'results' | 'now' | 'auto';

const TILE_TEXT: Record<HiringAgentKey, string> = {
  SCREENING: 'Checks new applicants against each role',
  TASK_REVIEW: 'Tries each submitted task and scores it',
  WELLFOUND: 'Brings in new applicants and screens them',
};

const VERDICTS: HiringAgentVerdict[] = ['YES', 'MAYBE', 'NO', 'UNSURE'];

const RUN_STATUS: Record<HiringAgentRunStatus, string> = {
  QUEUED: 'waiting to start',
  RUNNING: 'running',
  DONE: '',
  FAILED: 'didn’t finish',
  CANCELLED: 'stopped',
};

/** The stages each agent's people can still be moved on from here. */
const ACTIONS: Record<
  HiringAgentKey,
  {
    stages: APPLICATION_STAGE[];
    go: { label: string; many: string; template: string };
    reject: string;
  }
> = {
  SCREENING: {
    stages: [APPLICATION_STAGE.APPLIED, APPLICATION_STAGE.SHORTLISTED],
    go: {
      label: 'Send task',
      many: 'Send task to',
      template: QUICK_ACTION_TEMPLATES.sendTask,
    },
    reject: QUICK_ACTION_TEMPLATES.rejectNotFit,
  },
  TASK_REVIEW: {
    stages: [APPLICATION_STAGE.TASK_REVIEW],
    go: {
      label: 'Interview',
      many: 'Invite',
      template: QUICK_ACTION_TEMPLATES.interview,
    },
    reject: QUICK_ACTION_TEMPLATES.rejectAfterTask,
  },
  WELLFOUND: {
    stages: [APPLICATION_STAGE.APPLIED, APPLICATION_STAGE.SHORTLISTED],
    go: {
      label: 'Send task',
      many: 'Send task to',
      template: QUICK_ACTION_TEMPLATES.sendTask,
    },
    reject: QUICK_ACTION_TEMPLATES.rejectNotFit,
  },
};

/** "16:00" as "4:00 PM". */
const clock = (time: string) => {
  const [h, m] = time.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

/** "2027-01-04" as "Mon 4 Jan". */
const dayLabel = (day: string) =>
  new Date(`${day}T12:00:00`)
    .toLocaleDateString('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    })
    .replace(',', '');

const stamp = (value: string) =>
  new Date(value)
    .toLocaleString('en-GB', {
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    })
    .replace(/ (am|pm)$/i, (s) => s.toUpperCase());

const counted = (n: number, noun: string) =>
  `${n} ${n === 1 ? noun.replace(/s$/, '') : noun}`;

const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');

const focusRing =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-neutral-950';

/* --------------------------------- pieces --------------------------------- */

const Chip = ({
  on,
  onClick,
  children,
}: {
  on: boolean;
  onClick: () => void;
  children: ReactNode;
}) => (
  <button
    type="button"
    aria-pressed={on}
    onClick={onClick}
    className={cn(
      'min-h-11 rounded-full px-4 text-sm font-semibold transition-colors',
      on
        ? 'bg-neutral-100 text-neutral-950'
        : 'bg-white/10 text-neutral-100 hover:bg-white/[0.16]',
      focusRing,
    )}
  >
    {children}
  </button>
);

const Solid = ({
  color,
  disabled,
  onClick,
  children,
}: {
  color: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) => (
  <button
    type="button"
    disabled={disabled}
    onClick={onClick}
    style={{ backgroundColor: color, color: AGENT_INK }}
    className={cn(
      'min-h-12 rounded-full px-6 text-[15px] font-bold transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50',
      focusRing,
    )}
  >
    {children}
  </button>
);

const Outline = ({
  onClick,
  disabled,
  label,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  label?: string;
  children: ReactNode;
}) => (
  <button
    type="button"
    aria-label={label}
    disabled={disabled}
    onClick={onClick}
    className={cn(
      'min-h-11 rounded-full border border-white/40 px-4 text-sm font-semibold text-neutral-100 transition-colors hover:border-white/70 hover:bg-white/5 disabled:opacity-50',
      focusRing,
    )}
  >
    {children}
  </button>
);

const Question = ({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) => (
  <div className="flex flex-col gap-2.5">
    <h3 className="text-base font-bold text-white">{title}</h3>
    {children}
  </div>
);

/** The last line of each tab: what will happen, and the button for it. */
const Foot = ({
  note,
  children,
}: {
  note: ReactNode;
  children?: ReactNode;
}) => (
  <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-2">
    <p
      aria-live="polite"
      className="min-w-0 flex-[1_1_220px] text-sm text-neutral-400"
    >
      {note}
    </p>
    {children}
  </div>
);

const RolePicker = ({
  roles,
  value,
  onChange,
  showWaiting,
}: {
  roles: AgentRole[];
  value: string[];
  onChange: (ids: string[]) => void;
  showWaiting: boolean;
}) => {
  const total = roles.reduce((n, r) => n + (r.waiting ?? 0), 0);
  const counts = showWaiting && roles.some((r) => r.waiting !== null);
  return (
    <div className="custom-scrollbar flex max-h-56 flex-wrap gap-2 overflow-y-auto p-0.5">
      <Chip on={!value.length} onClick={() => onChange([])}>
        {counts ? `All roles, ${total} waiting` : 'All open roles'}
      </Chip>
      {roles.map((r) => (
        <Chip
          key={r.id}
          on={value.includes(r.id)}
          onClick={() =>
            onChange(
              value.includes(r.id)
                ? value.filter((id) => id !== r.id)
                : [...value, r.id],
            )
          }
        >
          {r.title}
          {counts ? ` ${r.waiting}` : ''}
        </Chip>
      ))}
    </div>
  );
};

/** Null is everyone; an empty box is ''. */
type Limit = number | null | '';

const NumberPicker = ({
  label,
  value,
  onChange,
  waiting,
  allLabel,
}: {
  label: string;
  value: Limit;
  onChange: (value: Limit) => void;
  /** How many there are, when known: shown for "all", and the most allowed. */
  waiting: number | null;
  allLabel: string;
}) => (
  <Question title={label}>
    <div className="flex flex-wrap items-center gap-2.5">
      <input
        type="number"
        min={1}
        max={waiting ?? MAX_AGENT_PEOPLE}
        inputMode="numeric"
        aria-label={label}
        placeholder={value === null ? 'All' : 'Number'}
        value={value === null ? (waiting ?? '') : value}
        onChange={(e) => {
          const n = Math.floor(Number(e.target.value));
          onChange(
            e.target.value === '' || !(n >= 1)
              ? ''
              : Math.min(n, waiting || MAX_AGENT_PEOPLE),
          );
        }}
        className={cn(
          'h-12 w-28 rounded-2xl border border-white/40 bg-black px-3.5 text-base text-white placeholder:text-neutral-400',
          focusRing,
        )}
      />
      <Chip
        on={value === null || (waiting !== null && value === waiting)}
        onClick={() => onChange(null)}
      >
        {allLabel}
      </Chip>
    </div>
  </Question>
);

/* ---------------------------------- tabs ---------------------------------- */

const RunNow = ({
  agent,
  color,
  connected,
  busy,
  onRun,
}: {
  agent: AgentView;
  color: string;
  connected: boolean;
  busy: boolean;
  onRun: (openingIds: string[], limit: number | null) => void;
}) => {
  const meta = AGENT_META[agent.key];
  const [openingIds, setOpeningIds] = useState<string[]>([]);
  const [limit, setLimit] = useState<Limit>(null);
  const picked = agent.roles.filter(
    (r) => !openingIds.length || openingIds.includes(r.id),
  );
  const waiting = meta.stage
    ? picked.reduce((n, r) => n + (r.waiting ?? 0), 0)
    : null;
  const amount =
    waiting === null
      ? limit
      : limit === null
        ? waiting
        : limit === ''
          ? ''
          : Math.min(limit, waiting);
  const running = !!agent.shown && isLive(agent.shown);
  const nobody = waiting === 0;

  const note = !connected
    ? 'Your computer isn’t connected yet, so nothing can run.'
    : running
      ? `${meta.name} is already running.`
      : !agent.roles.length
        ? 'You don’t lead an open role this agent can work on.'
        : nobody
          ? 'Nobody is waiting here.'
          : amount === ''
            ? 'Type a number, or choose all.'
            : waiting === null
              ? `${amount === null ? 'All new' : `Up to ${amount} new`} applicants, from ${openingIds.length ? counted(picked.length, 'roles') : 'all your open roles'}.`
              : `${amount} of ${waiting} waiting, oldest first.`;
  return (
    <>
      <Question title="Which roles?">
        <RolePicker
          roles={agent.roles}
          value={openingIds}
          onChange={setOpeningIds}
          showWaiting
        />
        {agent.needRules.length > 0 && (
          <p className="text-sm text-neutral-400">
            Not listed, because they have no screening rules yet:{' '}
            {agent.needRules.join(', ')}.
          </p>
        )}
      </Question>
      <NumberPicker
        label={`How many ${meta.noun}?`}
        value={amount}
        onChange={setLimit}
        waiting={waiting}
        allLabel={waiting === null ? 'All new' : `Select all ${waiting}`}
      />
      <Foot note={note}>
        <Solid
          color={color}
          disabled={
            busy ||
            !connected ||
            running ||
            nobody ||
            !agent.roles.length ||
            amount === ''
          }
          onClick={() =>
            amount !== '' &&
            onRun(openingIds, limit === null ? null : (amount as number))
          }
        >
          {meta.verb}
          {typeof amount === 'number' && amount > 0
            ? ` ${counted(amount, meta.noun)}`
            : amount === null
              ? ' all new'
              : ''}
        </Solid>
      </Foot>
    </>
  );
};

const AutoRuns = ({
  agent,
  color,
  dayOff,
  busy,
  canEdit,
  onSave,
}: {
  agent: AgentView;
  color: string;
  dayOff: AgentsPage['dayOff'];
  busy: boolean;
  canEdit: boolean;
  onSave: (schedule: HiringAgentSchedule) => void;
}) => {
  const meta = AGENT_META[agent.key];
  const saved = agent.schedule;
  const [on, setOn] = useState(saved.on);
  const [time, setTime] = useState(saved.time);
  const [openingIds, setOpeningIds] = useState(saved.openingIds);
  const [limit, setLimit] = useState<Limit>(saved.limit);
  const dirty =
    on !== saved.on ||
    time !== saved.time ||
    limit !== saved.limit ||
    [...openingIds].sort().join() !== [...saved.openingIds].sort().join();

  return (
    <>
      <div className="flex items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-bold text-white">Run by itself</h3>
          <p className="text-sm text-neutral-400">
            {on ? 'On' : 'Off. It only runs when you press Run.'}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label="Run by itself"
          onClick={() => setOn((v) => !v)}
          className={cn('rounded-full py-1', focusRing)}
        >
          <span
            style={on ? { backgroundColor: color } : undefined}
            className={cn(
              'flex h-9 w-[68px] items-center rounded-full p-1',
              on ? 'justify-end' : 'justify-start bg-white/15',
            )}
          >
            <span
              className={cn(
                'size-7 rounded-full',
                on ? 'bg-neutral-950' : 'bg-neutral-400',
              )}
            />
          </span>
        </button>
      </div>
      {on && (
        <>
          <Question title="When?">
            <div className="flex flex-wrap items-center gap-3">
              <input
                type="time"
                aria-label="Time it runs"
                value={time}
                onChange={(e) => e.target.value && setTime(e.target.value)}
                className={cn(
                  'h-12 rounded-2xl border border-white/40 bg-black px-3.5 text-base text-white [color-scheme:dark]',
                  focusRing,
                )}
              />
              <span className="text-[15px] font-semibold text-white">
                Monday to Friday
              </span>
            </div>
            <p className="text-sm text-neutral-400">
              Skips weekends and your company’s holidays.
              {dayOff
                ? ` Next day off: ${dayLabel(dayOff.date)}, ${dayOff.name}.`
                : ''}
            </p>
          </Question>
          <Question title="Which roles?">
            <RolePicker
              roles={agent.roles}
              value={openingIds}
              onChange={setOpeningIds}
              showWaiting={false}
            />
          </Question>
          <NumberPicker
            label={`How many ${meta.noun} at most?`}
            value={limit}
            onChange={setLimit}
            waiting={null}
            allLabel={meta.stage ? 'All waiting' : 'All new'}
          />
        </>
      )}
      <Foot
        note={
          on && limit === ''
            ? 'Type a number, or choose all.'
            : dirty
              ? 'Not saved yet.'
              : agent.nextRun
                ? `Next run: ${dayLabel(agent.nextRun)}, ${clock(saved.time)}, India time.`
                : ''
        }
      >
        {canEdit && (
          <Solid
            color={color}
            disabled={busy || !dirty || (on && limit === '')}
            onClick={() =>
              onSave({
                on,
                time,
                openingIds,
                limit: limit === '' ? saved.limit : limit,
              })
            }
          >
            Save
          </Solid>
        )}
      </Foot>
    </>
  );
};

/* ---------------------------------- page ---------------------------------- */

/** The Agents page of the Hiring space: run them, see results, decide. */
export const HiringAgents = ({
  companyId,
  canEdit,
  openApplicant,
  compose,
}: HiringSectionProps) => {
  const [page, setPage] = useState<AgentsPage | null>(null);
  const [failed, setFailed] = useState(false);
  const [key, setKey] = useState<HiringAgentKey>('SCREENING');
  const [tab, setTab] = useState<Tab>('results');
  const [runId, setRunId] = useState<string | null>(null);
  const [filter, setFilter] = useState<HiringAgentVerdict | null>(null);
  const [ticked, setTicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const detail = useRef<HTMLElement>(null);
  /** Only the newest load may set the page. */
  const latest = useRef(0);

  const load = useCallback(
    async (silent: boolean) => {
      latest.current += 1;
      const mine = latest.current;
      const query = new URLSearchParams({ companyId });
      if (runId) query.set('runId', runId);
      try {
        const res = await PortalSdk.getData(
          `/api/hiring/agents?${query}`,
          null,
        );
        if (mine !== latest.current) return;
        setPage(res?.data ?? null);
        setFailed(false);
      } catch (err) {
        if (silent || mine !== latest.current) return;
        setFailed(true);
        toast.error(errorText(err, 'Could not load your agents.'));
      }
    },
    [companyId, runId],
  );
  useEffect(() => {
    load(false);
  }, [load]);

  const live = !!page?.agents.some((a) => a.shown && isLive(a.shown));
  useEffect(() => {
    const timer = setInterval(
      () => document.visibilityState === 'visible' && load(true),
      live ? LIVE_MS : IDLE_MS,
    );
    return () => clearInterval(timer);
  }, [load, live]);

  if (!page)
    return failed ? (
      <div className="flex flex-col items-start gap-3 text-sm text-neutral-300">
        Your agents didn’t load.
        <Outline onClick={() => load(false)}>Try again</Outline>
      </div>
    ) : (
      <SkeletonRows rows={6} />
    );

  const agent = page.agents.find((a) => a.key === key)!;
  const meta = AGENT_META[key];
  const color = AGENT_COLOR[key];
  const run = agent.shown;
  const running = !!run && isLive(run);
  const connected = !!page.checkedAt;

  const show = (next: HiringAgentKey, nextTab: Tab) => {
    setKey(next);
    setTab(nextTab);
    setRunId(null);
    setFilter(null);
    setTicked([]);
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    requestAnimationFrame(() =>
      detail.current?.scrollIntoView({
        block: 'nearest',
        behavior: calm ? 'auto' : 'smooth',
      }),
    );
  };

  /** Runs a change that answers with the whole page. */
  const change = async (work: Promise<any>, done: string) => {
    setBusy(true);
    latest.current += 1;
    try {
      const res = await work;
      latest.current += 1;
      setPage(res.data);
      toast.success(done);
      return true;
    } catch (err) {
      toast.error(errorText(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const start = async (openingIds: string[], limit: number | null) => {
    const ok = await change(
      PortalSdk.postData('/api/hiring/agents', {
        companyId,
        agent: key,
        openingIds,
        limit,
      }),
      `${meta.name} will start when your computer next checks in`,
    );
    if (ok) {
      setTab('results');
      setRunId(null);
      setFilter(null);
      setTicked([]);
    }
  };

  /* -------------------------------- results ------------------------------- */

  const people = new Map(page.applications.map((a) => [a.id, a]));
  const roleOf = (a: ApplicationRow) =>
    page.openings.find((o) => o.id === a.openingId)?.title ?? '';
  const actions = ACTIONS[key];
  const rows = (run?.results ?? [])
    .map((result) => ({ result, person: people.get(result.applicationId) }))
    .filter(
      (r): r is { result: HiringAgentResult; person: ApplicationRow } =>
        !!r.person,
    )
    .sort(
      (a, b) =>
        VERDICTS.indexOf(a.result.verdict) -
          VERDICTS.indexOf(b.result.verdict) ||
        (b.result.score ?? -1) - (a.result.score ?? -1),
    );
  const good = rows.filter((r) => r.result.verdict === 'YES').length;
  const shownRows = rows.filter((r) => !filter || r.result.verdict === filter);
  const canMove = (a: ApplicationRow) =>
    canEdit && actions.stages.includes(a.stage);
  const picked = rows
    .filter((r) => ticked.includes(r.person.id) && canMove(r.person))
    .map((r) => r.person);
  const left = DAILY_EMAIL_LIMIT - page.sentToday;

  const email = (recipients: ApplicationRow[], template: string) => {
    if (recipients.length > left) {
      toast.error(
        left > 0
          ? `Only ${left} of today’s ${DAILY_EMAIL_LIMIT} emails are left. Choose fewer people, or send the rest tomorrow.`
          : `Today’s ${DAILY_EMAIL_LIMIT} emails have all gone out. Send these tomorrow.`,
      );
      return;
    }
    const opening = page.openings.find((o) => o.id === recipients[0].openingId);
    if (!opening) return;
    compose({
      recipients,
      opening,
      template,
      roleOf,
      capDaily: true,
      onSent: () => {
        setTicked([]);
        load(true);
      },
    });
  };

  const inRun = run?.applicationIds?.length ?? 0;
  const big =
    tab === 'auto'
      ? agent.schedule.on
        ? clock(agent.schedule.time)
        : 'Off'
      : tab === 'now' && meta.stage
        ? String(agent.roles.reduce((n, r) => n + (r.waiting ?? 0), 0))
        : tab === 'results' && run
          ? rows.length
            ? String(good)
            : String(inRun || '–')
          : '–';
  const bigText =
    tab === 'auto'
      ? agent.schedule.on
        ? 'Monday to Friday'
        : 'Runs only when you ask'
      : tab === 'now'
        ? meta.stage
          ? `${meta.noun} waiting`
          : 'New applicants are counted once it runs'
        : run
          ? rows.length
            ? `${meta.counted} ${rows.length}`
            : inRun
              ? `${counted(inRun, meta.noun).replace(/^\d+ /, '')} in this run`
              : 'No results yet'
          : 'No runs yet';

  return (
    <div className="flex flex-col gap-7">
      {!connected && (
        <p className="rounded-2xl border border-amber-300/30 bg-amber-300/10 px-4 py-3 text-sm text-amber-100">
          Your computer isn’t connected yet. The agents run in the Claude app on
          your Mac: ask Claude there to “set up my portal agent runs”, and this
          message goes away once it checks in.
        </p>
      )}

      <section
        aria-label="Agents"
        className="grid grid-cols-1 gap-5 md:grid-cols-3"
      >
        {page.agents.map((a) => {
          const isOn = a.key === key;
          const busyTile = !!a.shown && isLive(a.shown);
          const total = a.shown?.applicationIds.length ?? 0;
          const done = a.shown?.results.length ?? 0;
          return (
            <div
              key={a.key}
              style={{ backgroundColor: AGENT_COLOR[a.key], color: AGENT_INK }}
              className={cn(
                'relative flex flex-col overflow-hidden rounded-3xl p-5',
                isOn &&
                  'ring-[3px] ring-neutral-100 ring-offset-4 ring-offset-neutral-950',
              )}
            >
              <button
                type="button"
                aria-pressed={isOn}
                aria-label={`Show ${AGENT_META[a.key].name}`}
                onClick={() => show(a.key, 'results')}
                className="absolute inset-0 rounded-3xl focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-neutral-950"
              />
              <AgentArt agent={a.key} />
              <h2 className="pointer-events-none mt-2 text-lg font-bold">
                {AGENT_META[a.key].name}
              </h2>
              <p className="pointer-events-none text-sm font-medium">
                {TILE_TEXT[a.key]}
              </p>
              <div className="pointer-events-none mt-auto flex items-center justify-between gap-2 pt-4">
                <span className="text-[13px] font-medium">
                  {busyTile
                    ? a.shown?.status === 'QUEUED'
                      ? 'Waiting for your computer'
                      : a.shown?.step || 'Working on it'
                    : a.schedule.on
                      ? `Weekdays, ${clock(a.schedule.time)}`
                      : 'Only when you run it'}
                </span>
                <button
                  type="button"
                  aria-label={`${busyTile ? 'Show' : 'Run'} ${AGENT_META[a.key].name}`}
                  onClick={() => show(a.key, busyTile ? 'results' : 'now')}
                  className="pointer-events-auto relative min-h-11 rounded-full bg-neutral-950 px-[18px] text-sm font-bold text-neutral-100 hover:bg-neutral-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-950 focus-visible:ring-offset-2"
                >
                  {busyTile
                    ? a.shown?.status === 'QUEUED'
                      ? 'Queued'
                      : 'Running'
                    : 'Run'}
                </button>
              </div>
              {busyTile && total > 0 && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-0 left-0 h-1.5 bg-neutral-950 transition-[width]"
                  style={{ width: `${Math.min(100, (done / total) * 100)}%` }}
                />
              )}
            </div>
          );
        })}
      </section>

      <section
        ref={detail}
        aria-label={meta.name}
        className="flex flex-col overflow-hidden rounded-[28px] bg-neutral-900 lg:flex-row"
      >
        <div
          style={{ backgroundColor: color, color: AGENT_INK }}
          className="flex flex-col gap-3 p-7 lg:w-64 lg:shrink-0 xl:w-72"
        >
          <p className="text-base font-bold">{meta.name}</p>
          <div>
            <p
              className={cn(
                'font-bold leading-none',
                big.length > 3 ? 'text-5xl' : 'text-[88px]',
              )}
            >
              {big}
            </p>
            <p className="mt-2 text-[17px] font-semibold leading-snug">
              {bigText}
            </p>
          </div>
          <div className="mt-auto flex flex-col gap-1 pt-4 text-sm">
            <p className="font-bold">Runs by itself</p>
            <p>
              {agent.nextRun
                ? `Next: ${dayLabel(agent.nextRun)}, ${clock(agent.schedule.time)}`
                : 'Off'}
            </p>
            <p className="mt-2 font-bold">Past runs</p>
            {agent.runs.length === 0 && <p>None yet</p>}
            {agent.runs.map((r) => (
              <button
                key={r.id}
                type="button"
                aria-pressed={r.id === run?.id}
                onClick={() => {
                  setRunId(r.id);
                  setTab('results');
                  setFilter(null);
                  setTicked([]);
                }}
                className={cn(
                  '-mx-2 rounded-lg px-2 py-1 text-left hover:bg-black/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-950',
                  r.id === run?.id && 'bg-black/10 font-semibold',
                )}
              >
                {stamp(r.queuedAt)}
                {RUN_STATUS[r.status] && `, ${RUN_STATUS[r.status]}`}
              </button>
            ))}
          </div>
        </div>

        <div className="flex min-h-[540px] min-w-0 flex-1 flex-col gap-5 p-4 sm:p-7">
          <div className="flex flex-wrap gap-2 border-b border-white/10 pb-4">
            {(
              [
                ['results', 'Results'],
                ...(canEdit ? [['now', 'Run now']] : []),
                ['auto', 'Automatic runs'],
              ] as [Tab, string][]
            ).map(([id, label]) => (
              <Chip key={id} on={tab === id} onClick={() => setTab(id)}>
                {label}
              </Chip>
            ))}
          </div>

          {tab === 'now' && (
            <RunNow
              key={key}
              agent={agent}
              color={color}
              connected={connected}
              busy={busy}
              onRun={start}
            />
          )}

          {tab === 'auto' && (
            <AutoRuns
              key={`${key}:${JSON.stringify(agent.schedule)}`}
              agent={agent}
              color={color}
              dayOff={page.dayOff}
              busy={busy}
              canEdit={canEdit}
              onSave={(schedule) =>
                change(
                  PortalSdk.patchData('/api/hiring/agents', {
                    companyId,
                    agent: key,
                    schedule,
                  }),
                  'Saved',
                )
              }
            />
          )}

          {tab === 'results' && (
            <>
              {running && run && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white/[0.06] px-4 py-3">
                  <div aria-live="polite">
                    <p className="text-base font-bold text-white">
                      {run.status === 'QUEUED'
                        ? 'Waiting for your computer'
                        : run.step || 'Working on it'}
                    </p>
                    <p className="text-sm text-neutral-400">
                      {run.status === 'QUEUED'
                        ? `Keep your Mac on with Claude open.${page.checkedAt ? ` It last checked ${stamp(page.checkedAt)}.` : ''}`
                        : run.applicationIds.length
                          ? `${run.results.length} of ${run.applicationIds.length} done`
                          : `${run.results.length} done so far`}
                    </p>
                  </div>
                  {canEdit && (
                    <Outline
                      disabled={busy}
                      onClick={() =>
                        change(
                          PortalSdk.deleteData(
                            `/api/hiring/agents/runs/${run.id}`,
                            {},
                          ),
                          'Stopped',
                        )
                      }
                    >
                      Stop
                    </Outline>
                  )}
                </div>
              )}
              {!running && run?.summary && (
                <p
                  className={cn(
                    'text-sm',
                    run.status === 'FAILED'
                      ? 'text-amber-200'
                      : 'text-neutral-300',
                  )}
                >
                  {run.summary}
                </p>
              )}

              {run && !rows.length && !run.summary && !running && (
                <p className="text-sm text-neutral-300">
                  {run.status === 'CANCELLED'
                    ? 'You stopped this run before it had any results.'
                    : 'This run has no results.'}
                </p>
              )}

              {rows.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  <Chip on={!filter} onClick={() => setFilter(null)}>
                    All {rows.length}
                  </Chip>
                  {VERDICTS.map((v) => {
                    const n = rows.filter((r) => r.result.verdict === v).length;
                    return n ? (
                      <Chip
                        key={v}
                        on={filter === v}
                        onClick={() => setFilter(v)}
                      >
                        {meta.verdicts[v]} {n}
                      </Chip>
                    ) : null;
                  })}
                </div>
              )}

              {!run && (
                <div className="m-auto flex flex-col items-center gap-3 text-center">
                  <p className="text-xl font-bold text-white">No results yet</p>
                  <p className="text-sm text-neutral-400">
                    Run it once and what it finds shows here.
                  </p>
                  {canEdit && (
                    <Solid color={color} onClick={() => setTab('now')}>
                      Set up a run
                    </Solid>
                  )}
                </div>
              )}

              {shownRows.length > 0 && (
                <ul className="flex flex-col">
                  {shownRows.map(({ result, person }) => {
                    const movable = canMove(person);
                    return (
                      <li
                        key={person.id}
                        className="flex flex-wrap items-center justify-between gap-x-3.5 gap-y-2 border-b border-white/10 py-2.5"
                      >
                        <div className="flex min-w-0 flex-[1_1_270px] items-center gap-3.5">
                          {movable && (
                            <input
                              type="checkbox"
                              aria-label={`Select ${person.name}`}
                              checked={ticked.includes(person.id)}
                              onChange={() =>
                                setTicked((ids) =>
                                  ids.includes(person.id)
                                    ? ids.filter((id) => id !== person.id)
                                    : [...ids, person.id],
                                )
                              }
                              className={cn(
                                'size-5 shrink-0 accent-neutral-100',
                                focusRing,
                              )}
                            />
                          )}
                          <span
                            aria-hidden="true"
                            className="flex size-[42px] shrink-0 items-center justify-center rounded-[14px] bg-white/10 text-sm font-bold text-white"
                          >
                            {initials(person.name)}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              openApplicant(person, () => load(true))
                            }
                            className={cn(
                              'group min-w-0 flex-1 rounded-lg text-left',
                              focusRing,
                            )}
                          >
                            <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[15px] font-semibold text-white">
                              <span className="group-hover:underline">
                                {person.name}
                              </span>
                              <span className="font-medium text-neutral-400">
                                {roleOf(person)}
                              </span>
                              <span
                                style={
                                  result.verdict === 'YES'
                                    ? {
                                        backgroundColor: color,
                                        color: AGENT_INK,
                                      }
                                    : undefined
                                }
                                className={cn(
                                  'rounded-full px-2 py-0.5 text-[13px] font-bold',
                                  result.verdict === 'MAYBE'
                                    ? 'bg-neutral-100 text-neutral-950'
                                    : result.verdict !== 'YES' &&
                                        'bg-white/10 text-neutral-200',
                                )}
                              >
                                {meta.verdicts[result.verdict]}
                                {typeof result.score === 'number' &&
                                  `, ${result.score}/10`}
                              </span>
                            </span>
                            <span className="block text-sm text-neutral-400">
                              {result.reason}
                            </span>
                          </button>
                        </div>
                        {movable ? (
                          <div className="ml-auto flex gap-2">
                            <button
                              type="button"
                              aria-label={`${actions.go.label}: ${person.name}`}
                              onClick={() =>
                                email([person], actions.go.template)
                              }
                              className={cn(
                                'min-h-11 rounded-full bg-white/10 px-4 text-sm font-semibold text-white hover:bg-white/[0.16]',
                                focusRing,
                              )}
                            >
                              {actions.go.label}
                            </button>
                            <Outline
                              label={`Reject ${person.name}`}
                              onClick={() => email([person], actions.reject)}
                            >
                              Reject
                            </Outline>
                          </div>
                        ) : (
                          <span className="ml-auto text-sm font-semibold text-neutral-200">
                            In {STAGE_META[person.stage]?.label ?? person.stage}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}

              {!filter && !!run?.leftOut.length && (
                <div className="flex flex-col gap-2">
                  <h3 className="text-base font-bold text-white">
                    Not added ({run.leftOut.length})
                  </h3>
                  <ul className="flex flex-col gap-1.5 text-sm text-neutral-400">
                    {run.leftOut.map((p, i) => (
                      <li key={i}>
                        <span className="font-semibold text-neutral-100">
                          {p.name}
                        </span>
                        {p.role ? `, ${p.role}` : ''}: {p.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {rows.length > 0 && canEdit && (
                <Foot
                  note={`${picked.length ? `${picked.length} selected. ` : 'Tick people to email several at once. '}${page.sentToday} of ${DAILY_EMAIL_LIMIT} emails sent today.`}
                >
                  {picked.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      <Outline onClick={() => email(picked, actions.reject)}>
                        Reject {picked.length}
                      </Outline>
                      <Solid
                        color={color}
                        onClick={() => email(picked, actions.go.template)}
                      >
                        {actions.go.many} {picked.length}
                      </Solid>
                    </div>
                  )}
                </Foot>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  );
};
