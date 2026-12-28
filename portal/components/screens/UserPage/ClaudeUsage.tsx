'use client';

import dayjs from 'dayjs';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';

import { AT_LIMIT } from '@/lib/claude/usage/limits';
import {
  type AccountUsage,
  PERSONAL_SPONSOR,
  type PersonUsage,
  totalTokens,
} from '@/lib/claude/usage/types';
import { cn } from '@/lib/utils';
import { PortalSdk } from '@/utils/services/PortalSdk';

import {
  AdminButton,
  EmptyState,
  Icon,
  Panel,
  Pill,
  SkeletonRows,
} from '../Admin/shared/AdminUI';
import { errorText } from '../Admin/Workspace/shared';
import {
  agoWords,
  compact,
  FAINT,
  FlagPills,
  hours,
  limitsMissing,
  Meter,
  ModelMix,
  percent,
  resetWords,
  SUBTLE,
  TEXT,
  Tile,
  untoldNote,
  usd,
  WeekBarView,
} from '../ClaudeUsage/usageUI';

/*
 * The Claude tab of a person's page: one card for each Claude account they
 * use, with its weekly limit (cut into what each day added), its 5-hour
 * session, the week day by day, the models used and what the same tokens
 * would cost on the API. The numbers come from the usage script their Claude
 * runs before a worklog (lib/claude/usage). The person sees their own;
 * others need the Claude usage permission in a company they share.
 */

const SAY_SYNC = 'Say "sync my Claude usage" in Claude Code on your computer.';

const Section = ({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) => (
  <div>
    <div className="mb-2 flex items-baseline justify-between gap-3">
      <h4 className={cn('text-[12px] font-medium', SUBTLE)}>{title}</h4>
      {aside && (
        <div className={cn('text-right text-[12px]', SUBTLE)}>{aside}</div>
      )}
    </div>
    {children}
  </div>
);

const Big = ({ children }: { children: React.ReactNode }) => (
  <span className={cn('text-[22px] font-semibold tabular-nums', TEXT)}>
    {children}
  </span>
);

/** The weekly limit and the session, side by side. */
const Limits = ({
  account,
  isSelf,
  thisWeek,
}: {
  account: AccountUsage;
  isSelf: boolean;
  thisWeek: boolean;
}) => {
  const { weekBar, previousBar, now } = account;
  const peak = account.days.reduce(
    (best, d) =>
      d.sessionPeak != null && d.sessionPeak > (best?.sessionPeak ?? -1)
        ? d
        : best,
    null as AccountUsage['days'][number] | null,
  );
  if (!weekBar && !now?.week && !now?.session && !peak)
    return (
      <p className={cn('flex items-start gap-2 text-[12.5px]', SUBTLE)}>
        <Icon name="info" className="mt-0.5 text-[15px]" />
        {limitsMissing(account, isSelf)}
      </p>
    );

  // This week the bar is the limit now; a reset since the last reading
  // means the new week has nothing read yet.
  const resetSince = thisWeek && !!now?.week?.over;
  const hits = account.totals.sessionHits;
  const inWeek = thisWeek ? 'this week' : 'that week';
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <Section
        title="Weekly limit"
        aside={
          weekBar && !resetSince
            ? `${weekBar.reset * 1000 > Date.now() ? 'resets' : 'reset'} ${dayjs(
                weekBar.reset * 1000,
              ).format('ddd D MMM, h:mm A')}`
            : !weekBar && thisWeek && now?.week?.reset && !now.week.over
              ? `resets ${dayjs(now.week.reset * 1000).format('ddd D MMM, h:mm A')}`
              : null
        }
      >
        {weekBar ? (
          <>
            <div className="mb-2 flex items-baseline gap-2">
              <Big>{percent(weekBar.used)}</Big>
              <span className={cn('text-[12px]', SUBTLE)}>
                used{resetSince ? ' before it reset' : ''}
              </span>
              {weekBar.used >= AT_LIMIT && (
                <Pill tone="danger" icon="speed">
                  At the limit
                </Pill>
              )}
            </div>
            <WeekBarView bar={weekBar} />
            {resetSince && (
              <p className={cn('mt-2 text-[11.5px]', FAINT)}>
                It has reset since the last reading. The new week shows after
                the next sync.
              </p>
            )}
            {previousBar && (
              <div className="mt-4">
                <div className="mb-2 flex flex-wrap items-baseline gap-2">
                  <span
                    className={cn(
                      'text-[15px] font-semibold tabular-nums',
                      TEXT,
                    )}
                  >
                    {percent(previousBar.used)}
                  </span>
                  <span className={cn('text-[12px]', SUBTLE)}>
                    used before it reset on{' '}
                    {dayjs(previousBar.reset * 1000).format('ddd D MMM')}
                  </span>
                  {previousBar.used >= AT_LIMIT && (
                    <Pill tone="danger" icon="speed">
                      At the limit
                    </Pill>
                  )}
                </div>
                <WeekBarView bar={previousBar} />
              </div>
            )}
          </>
        ) : thisWeek && now?.week && !now.week.over ? (
          <>
            <div className="mb-2 flex items-baseline gap-2">
              <Big>{percent(now.week.used)}</Big>
              <span className={cn('text-[12px]', SUBTLE)}>
                used, read {agoWords(new Date(now.at * 1000).toISOString())}
              </span>
            </div>
            <Meter used={now.week.used} label="Weekly limit" />
          </>
        ) : (
          <p className={cn('text-[12.5px]', SUBTLE)}>No readings {inWeek}.</p>
        )}
      </Section>

      <Section
        title="Session (5 hours)"
        aside={
          thisWeek && now?.session && !now.session.over && now.session.reset
            ? `resets ${resetWords(now.session.reset)}`
            : null
        }
      >
        {thisWeek && now?.session ? (
          <>
            <div className="mb-2 flex items-baseline gap-2">
              <Big>{percent(now.session.used)}</Big>
              <span className={cn('text-[12px]', SUBTLE)}>
                {now.session.over
                  ? 'no session running'
                  : `used, read ${agoWords(new Date(now.at * 1000).toISOString())}`}
              </span>
            </div>
            <Meter used={now.session.used} label="Session limit" />
          </>
        ) : peak ? (
          <>
            <div className="mb-2 flex items-baseline gap-2">
              <Big>{percent(peak.sessionPeak ?? 0)}</Big>
              <span className={cn('text-[12px]', SUBTLE)}>
                highest, on {dayjs(peak.day).format('ddd D MMM')}
              </span>
            </div>
            <Meter used={peak.sessionPeak ?? 0} label="Highest session" />
          </>
        ) : (
          <p className={cn('text-[12.5px]', SUBTLE)}>No readings {inWeek}.</p>
        )}
        <p className={cn('mt-2 text-[11.5px]', FAINT)}>
          {peak && thisWeek && now?.session
            ? `Highest this week: ${percent(peak.sessionPeak ?? 0)} on ${dayjs(peak.day).format('ddd')}. `
            : ''}
          {hits
            ? `Hit the session limit ${hits === 1 ? 'once' : `${hits} times`} ${inWeek}.`
            : peak
              ? `No session hit its limit ${inWeek}.`
              : ''}
        </p>
      </Section>
    </div>
  );
};

/** The week as a table: a column for each day, tokens drawn as bars. */
const DayByDay = ({
  account,
  today,
}: {
  account: AccountUsage;
  today: string;
}) => {
  const max = Math.max(1, ...account.days.map((d) => totalTokens(d.tokens)));
  const rows: {
    label: string;
    hint?: string;
    cell: (d: AccountUsage['days'][number]) => React.ReactNode;
  }[] = [
    {
      label: 'Tokens',
      cell: (d) =>
        totalTokens(d.tokens) ? compact(totalTokens(d.tokens)) : '-',
    },
    {
      label: 'Replies',
      hint: 'Answers from Claude',
      cell: (d) => d.tokens.n || '-',
    },
    {
      label: 'Sessions',
      hint: 'Conversations started',
      cell: (d) => d.sessions || '-',
    },
    {
      label: 'Active',
      hint: 'Half hours with any use, added up',
      cell: (d) => (d.activeHours ? hours(d.activeHours) : '-'),
    },
    {
      label: 'Week limit',
      hint: 'How much of the weekly limit this day added',
      cell: (d) =>
        d.weekAdded
          ? `+${percent(d.weekAdded)}`
          : d.weekAdded === 0
            ? '0%'
            : '-',
    },
    {
      label: 'Session peak',
      hint: 'The highest the 5-hour session got that day',
      cell: (d) =>
        d.sessionPeak == null ? (
          '-'
        ) : (
          <span className="inline-flex items-center gap-0.5">
            {d.sessionHits > 0 && (
              <Icon name="speed" className="text-[12px] text-[#dc3c3d]" />
            )}
            {percent(d.sessionPeak)}
          </span>
        ),
    },
    {
      label: 'Worth',
      hint: 'What these tokens cost on the API',
      cell: (d) => (d.worth ? usd(d.worth) : '-'),
    },
  ];
  return (
    <div className="custom-scrollbar overflow-x-auto">
      <table className="w-full min-w-[520px] table-fixed text-[12px]">
        <thead>
          <tr>
            <th className="w-[92px]" />
            {account.days.map((d) => (
              <th key={d.day} className="px-1 pb-1 align-bottom font-normal">
                <div className="flex h-14 items-end justify-center">
                  <div
                    title={`${dayjs(d.day).format('ddd D MMM')}: ${compact(totalTokens(d.tokens))} tokens`}
                    className={cn(
                      'w-full max-w-[28px] rounded-t bg-[#338ced] auto-light:bg-[#257de0]',
                      d.day > today && 'hidden',
                    )}
                    style={{
                      height: totalTokens(d.tokens)
                        ? `${Math.max(3, (totalTokens(d.tokens) / max) * 100)}%`
                        : 0,
                    }}
                  />
                </div>
                <div
                  className={cn(
                    'mt-1 border-t border-white/10 pt-1 auto-light:border-black/10',
                    d.day === today ? cn('font-medium', TEXT) : SUBTLE,
                  )}
                >
                  {dayjs(d.day).format('ddd D')}
                </div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label}>
              <th
                scope="row"
                title={row.hint}
                className={cn('py-1 pr-2 text-left font-normal', SUBTLE)}
              >
                {row.label}
              </th>
              {account.days.map((d) => (
                <td
                  key={d.day}
                  className={cn(
                    'px-1 py-1 text-center tabular-nums',
                    d.day > today ? FAINT : TEXT,
                  )}
                >
                  {d.day > today ? '' : row.cell(d)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

const AccountCard = ({
  account,
  data,
  onSponsor,
}: {
  account: AccountUsage;
  data: PersonUsage;
  onSponsor: (account: AccountUsage, sponsor: string | null) => void;
}) => {
  const thisWeek = data.today >= data.from && data.today <= data.to;
  const paidBy =
    account.sponsor === PERSONAL_SPONSOR
      ? 'Personal'
      : data.companies.find((c) => c.id === account.sponsor)?.name;
  return (
    <Panel>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.07] px-5 py-4 auto-light:border-black/[0.088]">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className={cn('truncate text-[15px] font-semibold', TEXT)}>
              {account.label}
            </h3>
            {account.plan && <Pill tone="info">{account.plan}</Pill>}
            {account.sponsor === PERSONAL_SPONSOR && (
              <Pill icon="lock">Personal</Pill>
            )}
            {!account.hidden && <FlagPills flags={account.flags} />}
          </div>
          <p className={cn('mt-1 text-[12px]', SUBTLE)}>
            {[
              account.orgName,
              paidBy && paidBy !== 'Personal' ? `Paid by ${paidBy}` : null,
              `Last synced ${agoWords(account.lastSyncedAt)}`,
              account.devices.length
                ? `from ${account.devices.map((d) => d.name).join(', ')}`
                : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        {data.isSelf && (
          <label className={cn('flex items-center gap-2 text-[12px]', SUBTLE)}>
            Paid by
            <select
              value={account.sponsor ?? ''}
              onChange={(e) => onSponsor(account, e.target.value || null)}
              className="rounded-lg border border-white/10 bg-neutral-900 px-2 py-1.5 text-[12px] text-neutral-100 outline-none focus-visible:ring-2 focus-visible:ring-white/30 auto-light:border-black/10 auto-light:bg-white auto-light:text-neutral-900 auto-light:focus-visible:ring-black/30"
            >
              <option value="">Not said</option>
              {data.companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
              <option value={PERSONAL_SPONSOR}>Myself (personal)</option>
            </select>
          </label>
        )}
      </div>

      {account.hidden ? (
        <p
          className={cn(
            'flex items-start gap-2 px-5 py-5 text-[12.5px]',
            SUBTLE,
          )}
        >
          <Icon name="lock" className="mt-0.5 text-[15px]" />A personal account:
          they pay for it themselves, so its usage is not shown.
        </p>
      ) : (
        <div className="flex flex-col gap-6 px-5 py-5">
          {data.isSelf && account.sponsor === PERSONAL_SPONSOR && (
            <p className={cn('text-[12px]', FAINT)}>
              Only you see these numbers. Your companies see that this account
              exists, and nothing else.
            </p>
          )}
          {account.flags.includes('stale') && (
            <p className={cn('flex items-start gap-2 text-[12.5px]', SUBTLE)}>
              <Icon name="sync_problem" className="mt-0.5 text-[15px]" />
              Last synced {agoWords(account.lastSyncedAt)}, so the latest days
              may be missing. {data.isSelf ? SAY_SYNC : ''}
            </p>
          )}
          <Limits account={account} isSelf={data.isSelf} thisWeek={thisWeek} />
          {thisWeek && untoldNote(account) && (
            <p className={cn('flex items-start gap-2 text-[12.5px]', SUBTLE)}>
              <Icon name="info" className="mt-0.5 text-[15px]" />
              {untoldNote(account)}
            </p>
          )}
          {account.totals.tokens.n === 0 ? (
            <p className={cn('text-[12.5px]', SUBTLE)}>
              No Claude Code use on this account{' '}
              {thisWeek ? 'this week so far' : 'that week'}.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Tile
                  label="Tokens"
                  value={compact(totalTokens(account.totals.tokens))}
                  hint="Everything Claude read and wrote in the week, cache included"
                />
                <Tile
                  label="Replies"
                  value={account.totals.tokens.n.toLocaleString('en-US')}
                  hint="Answers from Claude"
                />
                <Tile
                  label="Active"
                  value={`${hours(account.totals.activeHours)} · ${account.totals.activeDays}d`}
                  hint="Half hours with any use, and days used"
                />
                <Tile
                  label="Worth on the API"
                  value={usd(account.totals.worth)}
                  hint="An estimate: what the same tokens cost at Claude API prices"
                />
              </div>
              <Section title="Day by day">
                <DayByDay account={account} today={data.today} />
              </Section>
              {account.models.length > 0 && (
                <Section title="Models">
                  <ModelMix models={account.models} />
                </Section>
              )}
            </>
          )}
        </div>
      )}
    </Panel>
  );
};

export const ClaudeUsagePanel = ({
  personId,
  name,
  initial,
}: {
  personId: string;
  name?: string | null;
  /** This week's data when the page already loaded it. */
  initial?: PersonUsage | null;
}) => {
  // The team table links to the week it was showing: ?tab=claude&week=…
  const asked = useSearchParams()?.get('week') ?? null;
  const [week, setWeek] = useState<string | null>(
    asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : null,
  );
  const [data, setData] = useState<PersonUsage | null>(
    week ? null : (initial ?? null),
  );
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    PortalSdk.getData(
      `/api/people/${personId}/claude-usage${week ? `?week=${week}` : ''}`,
      null,
    )
      .then((res) => {
        if (res?.data?.allowed) setData(res.data);
        else setError('You cannot see Claude usage here.');
      })
      .catch((err) => setError(errorText(err, 'Could not load Claude usage.')));
  }, [personId, week]);
  useEffect(() => {
    if (week === null && initial) return;
    load();
  }, [load, week, initial]);

  const setSponsor = async (account: AccountUsage, sponsor: string | null) => {
    try {
      await PortalSdk.patchData(`/api/claude/accounts/${account.id}`, {
        sponsor,
      });
      toast.success(
        sponsor === PERSONAL_SPONSOR
          ? 'Marked personal: only you see its numbers'
          : 'Saved',
      );
      load();
    } catch (err) {
      toast.error(errorText(err));
    }
  };

  if (error)
    return (
      <Panel>
        <EmptyState icon="error" title={error} />
      </Panel>
    );
  if (!data)
    return (
      <Panel>
        <SkeletonRows rows={4} />
      </Panel>
    );

  const thisWeek = data.today >= data.from && data.today <= data.to;
  const canGoBack = !!data.firstDay && data.firstDay < data.from;
  const who = data.isSelf ? 'you' : (name ?? 'they');
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className={cn('max-w-xl text-[12.5px]', SUBTLE)}>
          {data.isSelf
            ? 'Your Claude usage, synced by Claude Code before it logs your work. You see it, and so do the people in your company who look after Claude spend. Numbers only: never prompts, replies or file names.'
            : `How ${who} used Claude, synced from their Claude Code. Numbers only: never prompts, replies or file names.`}
        </p>
        <div className="flex items-center gap-1">
          <AdminButton
            size="sm"
            tone="ghost"
            icon="chevron_left"
            aria-label="Earlier week"
            disabled={!canGoBack}
            onClick={() =>
              setWeek(dayjs(data.from).subtract(7, 'day').format('YYYY-MM-DD'))
            }
          />
          <span
            className={cn(
              'min-w-[132px] text-center text-[12.5px] tabular-nums',
              TEXT,
            )}
          >
            {thisWeek
              ? 'This week'
              : `${dayjs(data.from).format('D MMM')} to ${dayjs(data.to).format('D MMM')}`}
          </span>
          <AdminButton
            size="sm"
            tone="ghost"
            icon="chevron_right"
            aria-label="Later week"
            disabled={thisWeek}
            onClick={() =>
              setWeek(dayjs(data.from).add(7, 'day').format('YYYY-MM-DD'))
            }
          />
        </div>
      </div>

      {data.accounts.length ? (
        data.accounts.map((account) => (
          <AccountCard
            key={account.id}
            account={account}
            data={data}
            onSponsor={setSponsor}
          />
        ))
      ) : (
        <Panel>
          <EmptyState
            icon="monitoring"
            title="No Claude usage yet"
            description={
              data.isSelf
                ? `It arrives the first time Claude Code logs your work from your computer. ${SAY_SYNC} Not connected yet? Settings, Connect Claude.`
                : `Nothing has been synced from ${name ?? 'their'} Claude Code yet.`
            }
          />
        </Panel>
      )}
    </div>
  );
};
