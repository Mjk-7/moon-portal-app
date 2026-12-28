'use client';

import dayjs from 'dayjs';
import Link from 'next/link';
import { Fragment, useEffect, useMemo, useState } from 'react';

import {
  type AccountUsage,
  type TeamUsage,
  type TeamUsageRow,
  totalTokens,
  type UsageFlag,
} from '@/lib/claude/usage/types';
import { cn } from '@/lib/utils';
import { useWorkspace } from '@/utils/hooks/useWorkspace';
import { PortalSdk } from '@/utils/services/PortalSdk';

import {
  agoShort,
  compact,
  FAINT,
  FlagPills,
  hours,
  Meter,
  percent,
  SUBTLE,
  TEXT,
  usd,
} from '../../ClaudeUsage/usageUI';
import {
  AdminButton,
  EmptyState,
  Icon,
  Panel,
  Pill,
  Segmented,
  SkeletonRows,
  StatCard,
  UserAvatar,
} from '../shared/AdminUI';
import { CompanyPicker, errorText, NeedsCompany } from '../Workspace/shared';

/*
 * Admin > Administration > Claude usage: everyone in one company and how
 * much of their Claude they used in a week. A row for each Claude account,
 * with its weekly limit, tokens, what those cost on the API, and when it
 * last synced. The flags point at spend worth a look: a limit hit, a seat
 * barely used, a sync gone quiet. A row opens the person's Claude tab.
 */

type Filter = 'all' | UsageFlag;

const TH = cn('px-2.5 py-2 text-left text-[11px] font-medium', SUBTLE);
const TD = 'px-2.5 py-2.5 align-middle';

/** The most a session reached in the week. */
const sessionPeak = (account: AccountUsage) =>
  account.days.reduce<number | null>(
    (best, d) =>
      d.sessionPeak != null && d.sessionPeak > (best ?? -1)
        ? d.sessionPeak
        : best,
    null,
  );

const AccountCells = ({ account }: { account: AccountUsage }) => {
  if (account.hidden)
    return (
      <>
        <td className={TD}>
          <div className={cn('text-[12.5px]', TEXT)}>{account.label}</div>
        </td>
        <td className={cn(TD, 'text-[12px]', FAINT)} colSpan={6}>
          <span className="inline-flex items-center gap-1.5">
            <Icon name="lock" className="text-[14px]" />A personal account: its
            usage is not shown.
          </span>
        </td>
      </>
    );
  const week = account.weekBar;
  const peak = sessionPeak(account);
  return (
    <>
      <td className={TD}>
        <div className={cn('max-w-[220px] truncate text-[12.5px]', TEXT)}>
          {account.label}
        </div>
        {(account.plan || account.orgName) && (
          <div className={cn('max-w-[220px] truncate text-[11px]', FAINT)}>
            {[account.plan, account.orgName].filter(Boolean).join(' · ')}
          </div>
        )}
      </td>
      <td className={cn(TD, 'min-w-[150px]')}>
        {week ? (
          <>
            <div className="flex items-center gap-2">
              <Meter
                used={week.used}
                label="Weekly limit"
                dense
                className="w-20 shrink-0"
              />
              <span className={cn('text-[12.5px] tabular-nums', TEXT)}>
                {percent(week.used)}
              </span>
            </div>
            {account.previousBar && (
              <div
                className={cn('mt-0.5 whitespace-nowrap text-[11px]', FAINT)}
              >
                {percent(account.previousBar.used)} before it reset on{' '}
                {dayjs(account.previousBar.reset * 1000).format('ddd')}
              </div>
            )}
          </>
        ) : (
          <span className={cn('text-[12px]', FAINT)}>No readings</span>
        )}
      </td>
      <td
        className={cn(
          TD,
          'whitespace-nowrap text-right text-[12.5px] tabular-nums',
          TEXT,
        )}
      >
        {peak == null ? <span className={FAINT}>-</span> : percent(peak)}
        {account.totals.sessionHits > 0 && (
          <span
            className={cn('ml-1 text-[11px]', SUBTLE)}
            title="Sessions that hit the 5-hour limit"
          >
            hit {account.totals.sessionHits}x
          </span>
        )}
      </td>
      <td className={cn(TD, 'text-right text-[12.5px] tabular-nums', TEXT)}>
        {totalTokens(account.totals.tokens)
          ? compact(totalTokens(account.totals.tokens))
          : '-'}
      </td>
      <td className={cn(TD, 'text-right text-[12.5px] tabular-nums', TEXT)}>
        {account.totals.worth ? usd(account.totals.worth) : '-'}
      </td>
      <td
        className={cn(
          TD,
          'whitespace-nowrap text-right text-[12.5px] tabular-nums',
          SUBTLE,
        )}
        title="Half hours with any use, and days used"
      >
        {account.totals.activeDays
          ? `${hours(account.totals.activeHours)} · ${account.totals.activeDays}d`
          : '-'}
      </td>
      <td
        className={cn(TD, 'whitespace-nowrap text-[12px]', SUBTLE)}
        title={
          account.lastSyncedAt
            ? dayjs(account.lastSyncedAt).format('ddd D MMM, h:mm A')
            : undefined
        }
      >
        {agoShort(account.lastSyncedAt)}
      </td>
    </>
  );
};

const PersonRows = ({
  row,
  week,
}: {
  row: TeamUsageRow;
  week: string | null;
}) => {
  const span = Math.max(1, row.accounts.length);
  const person = (
    <td className={cn(TD, 'align-top')} rowSpan={span}>
      <Link
        href={`/user/${row.user.id}?tab=claude${week ? `&week=${week}` : ''}`}
        className="group flex items-center gap-2.5 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-white/30"
      >
        <UserAvatar src={row.user.avatar} name={row.user.name} size={30} />
        <span className="min-w-0">
          <span
            className={cn(
              'block max-w-[170px] truncate text-[13px] font-medium group-hover:underline',
              TEXT,
            )}
          >
            {row.user.name ?? 'Unnamed'}
          </span>
          {row.user.positionTitle && (
            <span
              className={cn('block max-w-[170px] truncate text-[11px]', FAINT)}
            >
              {row.user.positionTitle}
            </span>
          )}
        </span>
      </Link>
    </td>
  );
  const flags = (
    <td className={cn(TD, 'align-top')} rowSpan={span}>
      <div className="flex flex-wrap gap-1">
        {row.flags.length ? (
          <FlagPills flags={row.flags} />
        ) : (
          <Pill tone="positive" icon="check">
            In use
          </Pill>
        )}
      </div>
    </td>
  );
  const line = 'border-t border-white/[0.06] auto-light:border-black/[0.07]';
  if (!row.accounts.length)
    return (
      <tr className={line}>
        {person}
        <td className={cn(TD, 'text-[12px]', FAINT)} colSpan={7}>
          Nothing synced from their Claude Code yet.
        </td>
        {flags}
      </tr>
    );
  return (
    <>
      {row.accounts.map((account, i) => (
        <tr key={account.id} className={i === 0 ? line : undefined}>
          {i === 0 && person}
          <AccountCells account={account} />
          {i === 0 && flags}
        </tr>
      ))}
    </>
  );
};

export const AdminClaudeUsage = ({
  selectedCompanyId,
  onSelectCompany,
}: {
  selectedCompanyId: string | null;
  onSelectCompany: (companyId: string) => void;
}) => {
  const { workCompanies, can } = useWorkspace();
  const readable = workCompanies.filter(
    (c) => !c.company.isPersonal && can(c.company.id, 'usage:read'),
  );
  const companyId = readable.some((c) => c.company.id === selectedCompanyId)
    ? selectedCompanyId
    : (readable[0]?.company.id ?? null);

  const [week, setWeek] = useState<string | null>(null);
  const [data, setData] = useState<TeamUsage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');

  useEffect(() => {
    if (!companyId) return;
    setData(null);
    setError(null);
    let stale = false;
    PortalSdk.getData(
      `/api/claude/team?companyId=${companyId}${week ? `&week=${week}` : ''}`,
      null,
    )
      .then((res) => !stale && setData(res?.data ?? null))
      .catch(
        (err) =>
          !stale && setError(errorText(err, 'Could not load Claude usage.')),
      );
    return () => {
      stale = true;
    };
  }, [companyId, week]);

  const summary = useMemo(() => {
    const rows = data?.rows ?? [];
    const open = rows.flatMap((r) => r.accounts.filter((a) => !a.hidden));
    const count = (flag: UsageFlag) =>
      rows.filter((r) => r.flags.includes(flag)).length;
    return {
      people: rows.length,
      synced: rows.filter((r) => !r.flags.includes('not_synced')).length,
      tokens: open.reduce((sum, a) => sum + totalTokens(a.totals.tokens), 0),
      worth: open.reduce((sum, a) => sum + a.totals.worth, 0),
      atLimit: count('at_limit'),
      underUsed: count('under_used'),
      notSynced: count('not_synced'),
      stale: count('stale'),
    };
  }, [data]);

  const rows = useMemo(() => {
    const weekUsed = (r: TeamUsageRow) =>
      Math.max(-1, ...r.accounts.map((a) => a.weekBar?.used ?? -1));
    const tokens = (r: TeamUsageRow) =>
      r.accounts.reduce((sum, a) => sum + totalTokens(a.totals.tokens), 0);
    return (data?.rows ?? [])
      .filter((r) => filter === 'all' || r.flags.includes(filter))
      .sort(
        (a, b) =>
          weekUsed(b) - weekUsed(a) ||
          tokens(b) - tokens(a) ||
          (a.user.name ?? '').localeCompare(b.user.name ?? ''),
      );
  }, [data, filter]);

  if (!companyId)
    return (
      <NeedsCompany text="Claude usage is for company owners, and for anyone they give the Claude usage permission." />
    );

  const thisWeek = !data || (data.today >= data.from && data.today <= data.to);
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CompanyPicker
          companies={readable}
          value={companyId}
          onChange={onSelectCompany}
        />
        <div className="flex items-center gap-1">
          <AdminButton
            size="sm"
            tone="ghost"
            icon="chevron_left"
            aria-label="Earlier week"
            disabled={!data}
            onClick={() =>
              data &&
              setWeek(dayjs(data.from).subtract(7, 'day').format('YYYY-MM-DD'))
            }
          />
          <span
            className={cn(
              'min-w-[132px] text-center text-[12.5px] tabular-nums',
              TEXT,
            )}
          >
            {!data
              ? ''
              : thisWeek
                ? 'This week'
                : `${dayjs(data.from).format('D MMM')} to ${dayjs(data.to).format('D MMM')}`}
          </span>
          <AdminButton
            size="sm"
            tone="ghost"
            icon="chevron_right"
            aria-label="Later week"
            disabled={!data || thisWeek}
            onClick={() =>
              data &&
              setWeek(dayjs(data.from).add(7, 'day').format('YYYY-MM-DD'))
            }
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Syncing their Claude"
          value={`${summary.synced} of ${summary.people}`}
          icon="sync"
          loading={!data && !error}
          hint="with a Claude account"
        />
        <StatCard
          label={thisWeek ? 'Tokens this week' : 'Tokens that week'}
          value={compact(summary.tokens)}
          icon="token"
          loading={!data && !error}
          hint={`Worth ${usd(summary.worth)} on the API`}
        />
        <StatCard
          label="At the limit"
          value={summary.atLimit}
          icon="speed"
          tone={summary.atLimit ? 'danger' : 'neutral'}
          loading={!data && !error}
          hint="may need a bigger plan"
          onClick={() => setFilter(filter === 'at_limit' ? 'all' : 'at_limit')}
        />
        <StatCard
          label="Under-used"
          value={summary.underUsed}
          icon="hourglass_bottom"
          tone={summary.underUsed ? 'warning' : 'neutral'}
          loading={!data && !error}
          hint="barely used their plan"
          onClick={() =>
            setFilter(filter === 'under_used' ? 'all' : 'under_used')
          }
        />
      </div>

      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] px-4 py-3 auto-light:border-black/[0.088]">
          <Segmented
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: `Everyone ${summary.people}` },
              { value: 'at_limit', label: `At the limit ${summary.atLimit}` },
              { value: 'under_used', label: `Under-used ${summary.underUsed}` },
              { value: 'stale', label: `Sync is old ${summary.stale}` },
              { value: 'not_synced', label: `Not synced ${summary.notSynced}` },
            ]}
          />
          <p className={cn('text-[11.5px]', FAINT)}>
            Numbers only. Prompts, replies and file names never leave their
            computer.
          </p>
        </div>
        {error ? (
          <EmptyState icon="error" title={error} />
        ) : !data ? (
          <SkeletonRows rows={6} />
        ) : !rows.length ? (
          <EmptyState
            icon="monitoring"
            title={filter === 'all' ? 'No one here yet' : 'No one matches'}
            description={
              filter === 'all'
                ? 'People in this company show here once they are members.'
                : 'Pick Everyone to see the whole company.'
            }
          />
        ) : (
          <div className="custom-scrollbar overflow-x-auto">
            <table className="w-full min-w-[940px] border-collapse">
              <thead>
                <tr>
                  <th className={TH}>Person</th>
                  <th className={TH}>Claude account</th>
                  <th
                    className={TH}
                    title="How much of the plan's weekly limit is used. At the limit: it is used up, or the session limit was hit 3 times or more in the week. Under-used: under 20% with the limit's week ending."
                  >
                    Weekly limit
                  </th>
                  <th
                    className={cn(TH, 'whitespace-nowrap text-right')}
                    title="The highest a 5-hour session got, and how often one hit its limit"
                  >
                    Session peak
                  </th>
                  <th className={cn(TH, 'text-right')}>Tokens</th>
                  <th
                    className={cn(TH, 'whitespace-nowrap text-right')}
                    title="What the same tokens cost at Claude API prices"
                  >
                    API worth
                  </th>
                  <th className={cn(TH, 'text-right')}>Active</th>
                  <th className={TH}>Synced</th>
                  <th className={TH}>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <Fragment key={row.user.id}>
                    <PersonRows row={row} week={week} />
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
};
