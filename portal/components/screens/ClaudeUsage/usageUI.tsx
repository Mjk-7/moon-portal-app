'use client';

import dayjs from 'dayjs';
import type { ReactNode } from 'react';

import { AT_LIMIT } from '@/lib/claude/usage/limits';
import {
  type AccountUsage,
  isApiKey,
  type ModelFamily,
  PERSONAL_SPONSOR,
  totalTokens,
  type UsageFlag,
  type WeekBar,
} from '@/lib/claude/usage/types';
import { cn } from '@/lib/utils';

import { Icon, Pill, type PillTone } from '../Admin/shared/AdminUI';

/*
 * The pieces the Claude usage screens share: the person's page
 * (UserPage/ClaudeUsage) and the team table (Admin/ClaudeUsage).
 *
 * Colour does one job per mark. A meter's fill says how close to the limit
 * it is (blue, then amber from 80%, red at the limit), always with the
 * number beside it. Model families keep one colour each, in a fixed order
 * checked for colour-blind separation on this surface. Text stays in the
 * text colours.
 */

export const TEXT = 'text-neutral-100 auto-light:text-neutral-900';
export const SUBTLE = 'text-neutral-400 auto-light:text-neutral-600';
export const FAINT = 'text-neutral-500';
/** The gap between touching marks is the surface showing through. */
const SURFACE_GAP = 'border-neutral-950 auto-light:border-white';

const FAMILY: Record<ModelFamily, { label: string; fill: string }> = {
  fable: { label: 'Fable', fill: 'bg-[#338ced] auto-light:bg-[#257de0]' },
  opus: { label: 'Opus', fill: 'bg-[#e76624] auto-light:bg-[#f47230]' },
  sonnet: { label: 'Sonnet', fill: 'bg-[#00a888] auto-light:bg-[#00b894]' },
  haiku: { label: 'Haiku', fill: 'bg-[#d28e05] auto-light:bg-[#f2a600]' },
  other: { label: 'Other', fill: 'bg-neutral-500' },
};
const FAMILY_ORDER: ModelFamily[] = [
  'fable',
  'opus',
  'sonnet',
  'haiku',
  'other',
];

/** 1,284 / 12.9K / 4.2M / 1.3B */
export function compact(n: number) {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e4) return `${(n / 1e3).toFixed(1)}K`;
  return Math.round(n).toLocaleString('en-US');
}

export function usd(n: number) {
  if (n >= 1000) return `$${(n / 1000).toFixed(1)}K`;
  if (n >= 100) return `$${Math.round(n)}`;
  return `$${n.toFixed(2)}`;
}

export const percent = (n: number) => `${Math.round(n)}%`;

export const hours = (n: number) =>
  n ? `${Number.isInteger(n) ? n : n.toFixed(1)}h` : '0h';

/** "Thu 3:30 PM", or "3:30 PM" when it is today. */
export function resetWords(reset: number) {
  const at = dayjs(reset * 1000);
  return at.isSame(dayjs(), 'day')
    ? at.format('h:mm A')
    : at.format('ddd h:mm A');
}

export function agoWords(iso: string | null) {
  if (!iso) return 'never';
  const minutes = dayjs().diff(dayjs(iso), 'minute');
  if (minutes < 2) return 'just now';
  if (minutes < 60) return `${minutes} minutes ago`;
  const h = Math.round(minutes / 60);
  if (h < 24) return h === 1 ? 'an hour ago' : `${h} hours ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

/** For table cells: "now", "8m ago", "3h ago", "2d ago". */
export function agoShort(iso: string | null) {
  if (!iso) return 'never';
  const minutes = dayjs().diff(dayjs(iso), 'minute');
  if (minutes < 2) return 'now';
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)}h ago`;
  return `${Math.round(minutes / (60 * 24))}d ago`;
}

/** How close to the limit a percentage is. */
const severity = (used: number) =>
  used >= AT_LIMIT ? 'critical' : used >= 80 ? 'warning' : 'accent';

const METER = {
  accent: {
    fill: 'bg-[#338ced] auto-light:bg-[#257de0]',
    track: 'bg-[#338ced]/15 auto-light:bg-[#257de0]/15',
  },
  warning: { fill: 'bg-[#fbb315]', track: 'bg-[#fbb315]/15' },
  critical: { fill: 'bg-[#dc3c3d]', track: 'bg-[#dc3c3d]/20' },
};

/** A thin meter: how much of a limit is used. The number goes beside it. */
export const Meter = ({
  used,
  label,
  dense,
  className,
}: {
  used: number;
  /** What it measures, for screen readers and hover. */
  label: string;
  dense?: boolean;
  className?: string;
}) => {
  const tone = METER[severity(used)];
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(used)}
      title={`${label}: ${percent(used)}`}
      className={cn(
        'w-full overflow-hidden rounded-full',
        dense ? 'h-1' : 'h-2',
        tone.track,
        className,
      )}
    >
      <div
        className={cn('h-full rounded-full', tone.fill)}
        style={{ width: `${Math.max(0, Math.min(used, 100))}%` }}
      />
    </div>
  );
};

const dayName = (day: string) => dayjs(day).format('ddd');

/**
 * The weekly limit as one bar cut into what each day added. Parts before the
 * Portal's first reading have no day and stay grey.
 */
export const WeekBarView = ({ bar }: { bar: WeekBar }) => {
  const tone = METER[severity(bar.used)];
  const parts = [
    ...(bar.before > 0
      ? [
          {
            key: 'before',
            name: 'Before the first sync',
            added: bar.before,
            grey: true,
          },
        ]
      : []),
    ...bar.segments
      .filter((s) => s.added > 0)
      .map((s) => ({
        key: s.day,
        name: dayjs(s.day).format('ddd D MMM'),
        added: s.added,
        grey: false,
      })),
  ];
  const scale = Math.max(100, bar.used);
  return (
    <div>
      <div
        role="img"
        aria-label={`Weekly limit ${percent(bar.used)} used: ${parts
          .map((p) => `${p.name} ${percent(p.added)}`)
          .join(', ')}`}
        className={cn(
          'flex h-2 w-full overflow-hidden rounded-full',
          tone.track,
        )}
      >
        {parts.map((p, i) => (
          <div
            key={p.key}
            title={`${p.name}: +${percent(p.added)}`}
            className={cn(
              'h-full',
              p.grey ? 'bg-neutral-500' : tone.fill,
              i < parts.length - 1 && 'border-r-2',
              SURFACE_GAP,
            )}
            style={{ width: `${(p.added / scale) * 100}%` }}
          />
        ))}
      </div>
      {parts.length > 0 && (
        <div
          className={cn(
            'mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px]',
            SUBTLE,
          )}
        >
          {parts.map((p) => (
            <span key={p.key} className="whitespace-nowrap">
              {p.grey ? 'Earlier' : dayName(p.key)}{' '}
              <span className={cn('font-medium tabular-nums', TEXT)}>
                +{percent(p.added)}
              </span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
};

/** Tokens by model family as one thin bar, with each model listed under it. */
export const ModelMix = ({ models }: { models: AccountUsage['models'] }) => {
  const total = models.reduce((sum, m) => sum + m.tokens, 0);
  if (!total) return null;
  const families = FAMILY_ORDER.map((family) => ({
    family,
    tokens: models
      .filter((m) => m.family === family)
      .reduce((sum, m) => sum + m.tokens, 0),
  })).filter((f) => f.tokens > 0);
  return (
    <div>
      <div
        role="img"
        aria-label={`Tokens by model: ${families
          .map(
            (f) =>
              `${FAMILY[f.family].label} ${percent((f.tokens / total) * 100)}`,
          )
          .join(', ')}`}
        className="flex h-2 w-full overflow-hidden rounded-full"
      >
        {families.map((f, i) => (
          <div
            key={f.family}
            title={`${FAMILY[f.family].label}: ${percent((f.tokens / total) * 100)} of tokens`}
            className={cn(
              'h-full',
              FAMILY[f.family].fill,
              i < families.length - 1 && 'border-r-2',
              SURFACE_GAP,
            )}
            style={{ width: `${(f.tokens / total) * 100}%` }}
          />
        ))}
      </div>
      <table className="mt-3 w-full text-[12px]">
        <thead>
          <tr className={cn('text-[11px]', FAINT)}>
            <th className="pb-1 pr-3 text-left font-normal">Model</th>
            <th className="pb-1 pr-3 text-right font-normal">Share</th>
            <th className="pb-1 pr-3 text-right font-normal">Tokens</th>
            <th className="pb-1 text-right font-normal">Worth on the API</th>
          </tr>
        </thead>
        <tbody>
          {models.map((m) => (
            <tr key={m.label}>
              <td className={cn('py-1 pr-3', TEXT)}>
                <span
                  className={cn(
                    'mr-2 inline-block size-2 rounded-full align-middle',
                    FAMILY[m.family].fill,
                  )}
                />
                {m.label}
              </td>
              <td className={cn('py-1 pr-3 text-right tabular-nums', SUBTLE)}>
                {percent((m.tokens / total) * 100)}
              </td>
              <td className={cn('py-1 pr-3 text-right tabular-nums', SUBTLE)}>
                {compact(m.tokens)}
              </td>
              <td className={cn('py-1 text-right tabular-nums', TEXT)}>
                {m.worth ? usd(m.worth) : '-'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

const FLAGS: Record<
  UsageFlag,
  { label: string; tone: PillTone; icon: string }
> = {
  at_limit: { label: 'At the limit', tone: 'danger', icon: 'speed' },
  under_used: {
    label: 'Under-used',
    tone: 'warning',
    icon: 'hourglass_bottom',
  },
  stale: { label: 'Sync is old', tone: 'neutral', icon: 'sync_problem' },
  not_synced: { label: 'Not synced', tone: 'neutral', icon: 'cloud_off' },
};

export const FlagPills = ({ flags }: { flags: UsageFlag[] }) => (
  <>
    {flags.map((flag) => (
      <Pill key={flag} tone={FLAGS[flag].tone} icon={FLAGS[flag].icon}>
        {FLAGS[flag].label}
      </Pill>
    ))}
  </>
);

/** Why an account shows no limit bars, and the one step that fixes it. */
export function limitsMissing(account: AccountUsage, isSelf: boolean): string {
  if (isApiKey(account.authMethod))
    return 'Runs that used an API key instead of a Claude account. An API key has no session or weekly limit.';
  const say = isSelf
    ? 'Say "sync my Claude usage" in Claude Code on that computer.'
    : 'They can say "sync my Claude usage" in Claude Code on that computer.';
  // How reading the limits went at the last sync, when the script said.
  switch (account.limitsState) {
    case 'ok':
      return 'No limit readings for this week yet. Claude Code saves them as it is used, and the next sync brings them here.';
    case 'signin':
      return isSelf
        ? 'The limits could not be read: outside the app, Claude Code on that computer is not signed in to a Claude plan. Run claude in a terminal there and sign in once with this account (/login); the bars come with the next sync.'
        : 'The limits could not be read: outside the app, Claude Code on their computer is not signed in to a Claude plan. They can run claude in a terminal there and sign in once with this account (/login).';
    case 'other':
      return "No limit readings for this account: in the terminal, Claude Code on that computer is signed in to another Claude account, and the limits read there are that one's.";
    case 'nolimits':
      return 'This sign-in has no session or weekly limit to read.';
    case 'noclaude':
      return 'The limits could not be read: the claude command was not found on that computer.';
    case 'old':
      return 'The limits could not be read: Claude Code on that computer is too old to give them. Updating it (claude update) fixes that.';
  }
  switch (account.statusline) {
    case 'on':
      return 'No limit readings yet. Claude Code saves them while it is open, and the next sync brings them here.';
    case 'other':
      return `The limit bars are off: this Claude has its own status line, and the script could not add to it without node or python3. ${say}`;
    case 'declined':
      return 'The limit bars are turned off on this computer (~/.portal/no-statusline).';
    default:
      return `The limit bars are not set up on this computer. ${say}`;
  }
}

/**
 * A line for an account whose computer runs a Claude Code too old to note
 * which sign-in each run used: runs with an API key may be in its numbers.
 */
export function untoldNote(account: AccountUsage): string | null {
  if (isApiKey(account.authMethod) && !account.email) return null;
  const devices = account.devices.filter((d) => (d.untold ?? 0) > 0);
  if (!devices.length) return null;
  const replies = devices.reduce((sum, d) => sum + (d.untold ?? 0), 0);
  return `${replies.toLocaleString('en-US')} recent ${replies === 1 ? 'reply' : 'replies'} on ${devices.map((d) => d.name).join(', ')} came from a Claude Code too old to note which sign-in it used. If any of them used an API key, they are counted here. Updating Claude Code there keeps such runs apart from then on.`;
}

export const sponsorWords = (
  account: AccountUsage,
  companies: { id: string; name: string }[],
) =>
  account.sponsor === PERSONAL_SPONSOR
    ? 'Personal'
    : (companies.find((c) => c.id === account.sponsor)?.name ?? null);

export const Tile = ({
  label,
  value,
  hint,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
}) => (
  <div
    className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2.5 auto-light:border-black/[0.08] auto-light:bg-black/[0.02]"
    title={hint}
  >
    <div className={cn('text-[11px]', SUBTLE)}>{label}</div>
    <div className={cn('mt-0.5 text-[17px] font-semibold tabular-nums', TEXT)}>
      {value}
    </div>
  </div>
);

export const tokensOf = (account: AccountUsage) =>
  totalTokens(account.totals.tokens);

export { Icon };
