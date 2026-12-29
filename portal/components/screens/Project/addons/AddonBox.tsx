'use client';

import dayjs from 'dayjs';
import { useState } from 'react';

import {
  ADDON_META,
  type AddonChange,
  type AddonMetric,
  type AddonShare,
  type AddonStats,
  type AddonType,
  type AddonView,
} from '@/lib/addons/types';
import { cn } from '@/lib/utils';

import {
  AdminButton,
  Icon,
  IconAction,
  Spin,
} from '../../Admin/shared/AdminUI';
import { ago } from '../types';
import { AddonLogo } from './AddonLogo';

/* --------------------------------- numbers -------------------------------- */

/** 12,345 → "12.3K". */
const short = new Intl.NumberFormat('en-US', {
  notation: 'compact',
  maximumSignificantDigits: 3,
});
const shortSigned = new Intl.NumberFormat('en-US', {
  notation: 'compact',
  maximumSignificantDigits: 3,
  signDisplay: 'exceptZero',
});
const exact = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });

const percentText = (percent: number) =>
  percent < 1 ? '<1%' : `${Math.round(percent)}%`;

/** "48 hrs +120". A dash until there is a number that old to compare. */
const Growth = ({
  change,
  span,
}: {
  change: AddonChange | null | undefined;
  span: string;
}) => {
  if (change === undefined) return null;
  const { value, step, from, to } = change ?? { value: 0 };
  return (
    <p
      title={
        from && `${dayjs(from).format('D MMM')} to ${dayjs(to).format('D MMM')}`
      }
      className="text-[11px] text-neutral-500"
    >
      {span}{' '}
      <span
        className={cn(
          'font-medium',
          value > 0 && 'text-emerald-300 auto-light:text-emerald-700',
          value < 0 && 'text-rose-300 auto-light:text-rose-700',
        )}
      >
        {!change
          ? '–'
          : // A rounded total hides changes smaller than its last digit.
            step && !value
            ? `<${short.format(step)}`
            : `${step ? '~' : ''}${shortSigned.format(value)}`}
      </span>
    </p>
  );
};

const Metric = ({ metric }: { metric: AddonMetric }) => {
  const { label, value, period, note, locked } = metric;
  return (
    <div className="min-w-0">
      <dt className="text-xs text-neutral-500" title={note}>
        {label}
      </dt>
      <dd>
        <p
          title={value === null ? note : exact.format(value)}
          className="mt-1 flex h-8 items-center text-2xl font-semibold tabular-nums text-white auto-light:text-neutral-950"
        >
          {locked ? (
            <Icon name="lock" className="text-[20px] text-neutral-500" />
          ) : value === null ? (
            '–'
          ) : (
            short.format(value)
          )}
        </p>
        {period && <p className="text-[11px] text-neutral-500">{period}</p>}
        <Growth change={metric.last48h} span="48 hrs" />
        {!locked && <Growth change={metric.last28d} span="28 days" />}
      </dd>
    </div>
  );
};

/* -------------------------------- audience -------------------------------- */

const GENDER_COLORS: Record<string, string> = {
  men: 'bg-[#338ced] auto-light:bg-[#257de0]',
  women: 'bg-[#e76624] auto-light:bg-[#f47230]',
  other: 'bg-[#00a888] auto-light:bg-[#00b894]',
};

const Countries = ({ shares }: { shares: AddonShare[] }) => (
  <ul className="flex flex-col gap-2">
    {shares.map((s) => (
      <li key={s.key}>
        <p className="flex justify-between gap-2">
          <span className="truncate" title={s.label}>
            {s.label}
          </span>
          <span className="tabular-nums">{percentText(s.percent)}</span>
        </p>
        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/[0.06] auto-light:bg-black/[0.06]">
          <div
            className="h-full rounded-full bg-white/45 auto-light:bg-black/45"
            style={{ width: `${s.percent}%` }}
          />
        </div>
      </li>
    ))}
  </ul>
);

const Gender = ({ shares }: { shares: AddonShare[] }) => (
  <div>
    <div className="flex h-1.5 gap-0.5" aria-hidden>
      {shares.map((s) => (
        <span
          key={s.key}
          className={cn(
            'min-w-0.5 first:rounded-l-full last:rounded-r-full',
            GENDER_COLORS[s.key],
          )}
          style={{ flex: s.percent }}
        />
      ))}
    </div>
    <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
      {shares.map((s) => (
        <li key={s.key} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className={cn('size-2 rounded-full', GENDER_COLORS[s.key])}
          />
          {s.label}
          <span className="tabular-nums">{percentText(s.percent)}</span>
        </li>
      ))}
    </ul>
  </div>
);

const Audience = ({ stats }: { stats: AddonStats }) => {
  const { countries, gender, audience } = stats;
  if (!countries && !gender) return null;
  return (
    <div className="mt-4 border-t border-white/[0.07] pt-3 text-xs text-neutral-300 auto-light:border-black/[0.088] auto-light:text-neutral-700">
      <p className="mb-2 text-neutral-500">{audience}</p>
      {countries?.length || gender?.length ? (
        <div className="grid gap-4 sm:grid-cols-[3fr_2fr] sm:gap-6">
          {!!countries?.length && <Countries shares={countries} />}
          {!!gender?.length && <Gender shares={gender} />}
        </div>
      ) : (
        <p className="text-neutral-500">
          Not enough people yet to show their countries and gender.
        </p>
      )}
    </div>
  );
};

/* ----------------------------- what is missing ---------------------------- */

/** Who has to sign in where, and what for. */
const SIGN_IN: Record<
  AddonType,
  {
    service: string;
    who: string;
    /** Why the box can't do without. */
    why?: string;
    /** What it adds to the numbers everyone may see. */
    more?: string;
  }
> = {
  YOUTUBE: {
    service: 'Google',
    who: 'The channel’s owner',
    more: 'watch hours, countries and gender',
  },
  GITHUB: {
    service: 'GitHub',
    who: 'Someone who can open it',
    why: 'This repo is private, or its link is wrong. ',
  },
  INSTAGRAM: {
    service: 'Instagram',
    who: 'The account’s owner',
    more: 'reach, countries and gender',
  },
};

/** What the box waits for: a heading, and who has to do what. */
const missing = ({ needs, type, readable }: AddonView) => {
  const { service, who, why = '', more } = SIGN_IN[type];
  switch (needs) {
    case 'RECONNECT':
      return {
        title: 'Needs connecting again',
        text: `${who} has to sign in to ${service} again: the last sign-in ended.`,
      };
    case 'CONNECT':
      return {
        title: readable ? `Connect it for ${more}` : 'Needs connecting',
        text: `${why}${who} signs in to ${service} once. The portal can only read the numbers.`,
      };
    case 'KEY':
      return {
        title: readable ? `Needs connecting for ${more}` : 'Needs connecting',
        text: readable
          ? `Signing in to ${service} is not set up on the portal yet. An admin has to add its keys first.`
          : `${why}The portal has no ${ADDON_META[type].name} keys yet. An admin has to add them first.`,
      };
    default:
      return null;
  }
};

const Missing = ({
  addon,
  connectUrl,
}: {
  addon: AddonView;
  /** Set for leads, who can start the sign-in. */
  connectUrl?: string;
}) => {
  const what = missing(addon);
  if (!what) return null;
  const canConnect = addon.needs !== 'KEY';
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-white/15 px-3 py-2.5 text-xs auto-light:border-black/20">
      <div className="min-w-48 flex-1">
        <p className="font-medium text-neutral-200 auto-light:text-neutral-800">
          {what.title}
        </p>
        <p className="mt-0.5 text-neutral-500">
          {what.text}
          {canConnect && !connectUrl && ' A project lead can start this.'}
        </p>
      </div>
      {canConnect && connectUrl && (
        <AdminButton
          size="sm"
          icon="link"
          onClick={() => window.location.assign(connectUrl)}
        >
          {addon.needs === 'RECONNECT' ? 'Connect again' : 'Connect'}
        </AdminButton>
      )}
    </div>
  );
};

/* ----------------------------------- box ---------------------------------- */

/** Its picture with the service's logo on it, or just the logo. */
const Picture = ({ addon }: { addon: AddonView }) => {
  const [broken, setBroken] = useState(false);
  const shown = !!addon.image && !broken;
  return (
    <span className="relative flex size-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] auto-light:border-black/[0.125] auto-light:bg-black/[0.04]">
      {shown && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={addon.image!}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setBroken(true)}
          className="size-full rounded-[11px] object-cover"
        />
      )}
      {shown ? (
        <span className="absolute -bottom-1 -right-1 flex size-5 items-center justify-center rounded-full bg-neutral-900 ring-1 ring-white/10 auto-light:bg-white auto-light:ring-black/10">
          <AddonLogo type={addon.type} className="size-3" />
        </span>
      ) : (
        <AddonLogo type={addon.type} className="size-5" />
      )}
    </span>
  );
};

/** One addon: what it is, its few numbers, and what is missing if any is. */
export const AddonBox = ({
  addon,
  reading,
  connectUrl,
  onRemove,
}: {
  addon: AddonView;
  /** Its numbers are being read now. */
  reading: boolean;
  /** These two are only set for the project's leads. */
  connectUrl?: string;
  onRemove?: () => void;
}) => {
  const { stats, statsAt, readable } = addon;
  // With no numbers to show, what the box waits for says it all.
  const problem = readable || stats ? addon.problem : null;
  const waiting = stats?.metrics.some(
    (m) => m.last48h === null || (!m.locked && m.last28d === null),
  );
  return (
    <article className="flex min-w-0 flex-col rounded-2xl border border-white/[0.07] bg-white/[0.02] p-4 auto-light:border-black/[0.088] auto-light:bg-black/[0.02]">
      <header className="flex items-center gap-3">
        <Picture key={addon.image} addon={addon} />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-semibold text-white auto-light:text-neutral-950">
            {addon.title}
          </h3>
          <a
            href={addon.url}
            target="_blank"
            rel="noopener noreferrer"
            className="block truncate text-xs text-neutral-500 hover:text-neutral-200 hover:underline auto-light:hover:text-neutral-800"
          >
            {addon.handle === addon.title
              ? `Open on ${ADDON_META[addon.type].name}`
              : addon.handle}
          </a>
        </div>
        {onRemove && (
          <IconAction
            icon="delete"
            label={`Remove ${addon.title}`}
            tone="danger"
            onClick={onRemove}
          />
        )}
      </header>

      {stats && (
        <>
          <dl className="mt-4 grid grid-cols-3 gap-3">
            {stats.metrics.map((m) => (
              <Metric key={m.key} metric={m} />
            ))}
          </dl>
          {stats.facts && (
            <p className="mt-3 text-xs text-neutral-500">
              {stats.facts.join(' · ')}
            </p>
          )}
          <Audience stats={stats} />
        </>
      )}
      {!stats && readable && !problem && (
        <p className="mt-4 flex items-center gap-2 text-xs text-neutral-500">
          {reading && <Spin className="size-3.5" />}
          {reading
            ? 'Getting the numbers…'
            : 'The numbers are on their way. Open this tab again in a minute.'}
        </p>
      )}

      {problem && (
        <p className="mt-4 flex items-start gap-1.5 text-xs text-amber-300 auto-light:text-amber-700">
          <Icon name="warning" className="mt-px text-[14px]" />
          {problem.message}
        </p>
      )}
      <Missing addon={addon} connectUrl={connectUrl} />

      {stats && (
        <p className="mt-auto pt-4 text-[11px] text-neutral-600 auto-light:text-neutral-500">
          {reading
            ? 'Updating…'
            : `Updated ${ago(statsAt).replace(/^[JY]/, (c) => c.toLowerCase())}`}
          {waiting && '. “–” means it is too early to say.'}
        </p>
      )}
    </article>
  );
};
