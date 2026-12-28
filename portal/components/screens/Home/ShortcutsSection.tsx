import Link from 'next/link';

import { APP_ROUTES } from '@/utils/constants/appInfo';

/**
 * Quick links to tools that don't need a tab of their own: flat black icons
 * on small white tiles that grow to fit their label. Add new shortcuts here.
 * One with no `href` opens a form on Home instead of a page.
 */
const SHORTCUTS: Array<{ label: string; icon: string; href?: string }> = [
  // Looking back over the person's days and work: their User page.
  { label: 'Past', icon: 'history', href: APP_ROUTES.user },
  { label: 'Meet', icon: 'calendar_month', href: APP_ROUTES.meet },
  { label: 'Goals', icon: 'flag', href: APP_ROUTES.goals },
  // Company and project plans: ideas broken into steps.
  { label: 'Plans', icon: 'map', href: APP_ROUTES.plans },
  // What they signed, what waits for their signature, their saved signature.
  { label: 'Docs', icon: 'description', href: APP_ROUTES.myDocuments },
  // Asking a company to pay back a bill, with a photo of it.
  { label: 'Reimburse', icon: 'receipt_long' },
  // Their company's holiday & leave policy and core principles.
  { label: 'Policies', icon: 'menu_book', href: '/policies/mine' },
  // The year's holidays and the month planner for the leave rule.
  { label: 'Holidays', icon: 'event', href: '/policies/mine?page=holidays' },
];

const TILE =
  'group flex min-w-16 flex-col items-center gap-0.5 rounded-xl bg-white px-2.5 py-2 text-neutral-900 transition-colors hover:bg-neutral-100';
const TILE_ICON =
  'material-symbols-outlined text-[26px] leading-none transition-transform group-hover:scale-110';
const TILE_LABEL = 'text-[11px] font-semibold text-neutral-800';

export const ShortcutsSection = ({
  onReimburse,
}: {
  /** Opens a reimbursement claim; left out for someone in no company. */
  onReimburse?: () => void;
}) => (
  <section aria-labelledby="home-shortcuts" className="mx-2 mt-4">
    <div className="mb-2 px-1">
      <h4
        id="home-shortcuts"
        className="text-[15px] font-bold leading-tight text-neutral-900"
      >
        Shortcuts
      </h4>
      <p className="text-[11px] text-neutral-500">
        Jump straight to the places you use every day
      </p>
    </div>
    <nav aria-label="Shortcuts" className="flex flex-wrap gap-2">
      {SHORTCUTS.map((shortcut) => {
        const tile = (
          <>
            <span className={TILE_ICON}>{shortcut.icon}</span>
            <span className={TILE_LABEL}>{shortcut.label}</span>
          </>
        );
        if (shortcut.href)
          return (
            <Link key={shortcut.label} href={shortcut.href} className={TILE}>
              {tile}
            </Link>
          );
        return onReimburse ? (
          <button
            key={shortcut.label}
            type="button"
            onClick={onReimburse}
            className={TILE}
          >
            {tile}
          </button>
        ) : null;
      })}
    </nav>
  </section>
);
