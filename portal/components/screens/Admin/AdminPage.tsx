'use client';

import type { User } from '@db/client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Toaster } from 'sonner';

import { hasPermission } from '@/lib/permissions/matching';
import { cn } from '@/lib/utils';
import { APP_ROUTES } from '@/utils/constants/appInfo';
import { useUser } from '@/utils/hooks/useUser';
import { useWorkspace } from '@/utils/hooks/useWorkspace';
import { PortalSdk } from '@/utils/services/PortalSdk';

import { AdminUsers } from './AdminUsers';
import {
  AdminAgreements,
  AdminAgreementTemplates,
  AdminRequiredDocuments,
  AdminSigningRules,
} from './Agreements/AdminAgreements';
import { AdminBadges } from './Badges/AdminBadges';
import { AdminBudget } from './Budget/AdminBudget';
import { AdminChatReports } from './ChatReports/AdminChatReports';
import { AdminClaudeUsage } from './ClaudeUsage/AdminClaudeUsage';
import { AdminFeedback } from './Feedback/AdminFeedback';
import { AdminOverview } from './Overview/AdminOverview';
import { AdminPayments } from './Payments/AdminPayments';
import SendNotifications from './SendNotifications';
import { AdminCommandPalette } from './shared/AdminCommandPalette';
import type { AdminTabId } from './shared/adminNav';
import {
  ADMIN_NAV_GROUPS,
  ADMIN_TABS,
  DEFAULT_ADMIN_TAB,
  getAdminTab,
  MOVED_TO_HIRING,
} from './shared/adminNav';
import { AdminButton, Icon, IconAction, UserAvatar } from './shared/AdminUI';
import { AdminCompanies } from './Workspace/AdminCompanies';
import { AdminProjects } from './Workspace/AdminProjects';
import { AdminRoles } from './Workspace/AdminRoles';
import { AdminTasks } from './Workspace/AdminTasks';

const SIDEBAR_STORAGE_KEY = 'tmd-admin-sidebar-collapsed';

/** Tabs that render the shared user list, so a load failure is worth reporting. */
const TABS_USING_USERS: AdminTabId[] = ['overview', 'users', 'notifications'];

const COMPANY_STORAGE_KEY = 'tmd-admin-company';

export const AdminPage = () => {
  const router = useRouter();
  const { user: adminUser } = useUser();
  const workspace = useWorkspace();
  const isAdmin = !!adminUser?.isAdmin;

  // Portal admins see every tab; others see the admin tabs their portal roles
  // open, and the company tabs. A company tab with its own permission (such as
  // hiring) only shows to people who hold it in some company, and the other
  // company tabs are left out for people who are here only for hiring.
  const { canPortal } = workspace;
  const hiringOnly =
    !workspace.isSuperAdmin &&
    !workspace.managesPortal &&
    workspace.managedCompanies.length === 0;
  const visibleTabs = useMemo(
    () =>
      ADMIN_TABS.filter((tab) => {
        // The budget is for company owners only, portal admins included.
        if (tab.ownerOnly)
          return workspace.workCompanies.some(
            (c) =>
              !c.company.isPersonal && !!c.member?.roleKeys?.includes('owner'),
          );
        if (isAdmin) return true;
        if (tab.access === 'admin')
          return !!tab.permission && canPortal(tab.permission);
        if (tab.permission) {
          const permission = tab.permission;
          return workspace.workCompanies.some((c) =>
            hasPermission(c.permissions, permission),
          );
        }
        return !hiringOnly;
      }),
    [isAdmin, canPortal, workspace.workCompanies, hiringOnly],
  );

  // Hiring, onboarding and courses are in their own space, linked below.
  const canHire =
    isAdmin ||
    workspace.workCompanies.some(
      (c) =>
        hasPermission(c.permissions, 'hiring:read') ||
        hasPermission(c.permissions, 'courses:edit'),
    );

  const [users, setUsers] = useState<User[]>([]);
  // Inactive people only show up where you look for them (the Users tab).
  const activeUsers = useMemo(
    () => users.filter((u) => u.status === 'ACTIVE'),
    [users],
  );
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [collapsed, setCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [activeTabId, setActiveTabId] = useState<AdminTabId>(DEFAULT_ADMIN_TAB);
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);

  const activeTab = visibleTabs.some((tab) => tab.id === activeTabId)
    ? getAdminTab(activeTabId)
    : getAdminTab(visibleTabs[0]?.id);

  // Nothing to manage here: send them back to the portal.
  useEffect(() => {
    if (!adminUser || workspace.loading) return;
    if (!isAdmin && !workspace.canOpenAdmin) router.replace(APP_ROUTES.home);
    // Here only for hiring: that's all in the Hiring space.
    else if (!visibleTabs.length && canHire) router.replace(APP_ROUTES.hiring);
  }, [
    adminUser,
    isAdmin,
    workspace.loading,
    workspace.canOpenAdmin,
    visibleTabs.length,
    canHire,
    router,
  ]);

  // Keep a company selected across the company tabs. A new visit opens on
  // the top company (companies come in the user's points order); a pick is
  // kept only for this browser tab, so an old pick doesn't stick forever.
  useEffect(() => {
    const ids = workspace.workCompanies.map((c) => c.company.id);
    if (companyId && ids.includes(companyId)) return;
    // A link can name the company (?companyId=), e.g. a new hire's onboarding.
    let saved: string | null = new URLSearchParams(window.location.search).get(
      'companyId',
    );
    try {
      if (!saved || !ids.includes(saved))
        saved = sessionStorage.getItem(COMPANY_STORAGE_KEY);
    } catch {
      /* storage unavailable */
    }
    setCompanyId(saved && ids.includes(saved) ? saved : (ids[0] ?? null));
  }, [workspace.workCompanies, companyId]);

  const selectCompany = useCallback((id: string) => {
    setCompanyId(id);
    setProjectId(null);
    try {
      sessionStorage.setItem(COMPANY_STORAGE_KEY, id);
    } catch {
      /* storage unavailable */
    }
  }, []);

  /* ----------------------------- data loading ----------------------------- */

  const fetchUsers = useCallback(async () => {
    if (!adminUser) return;
    setLoading(true);
    setLoadError(null);
    try {
      const data = await PortalSdk.getData('/api/user?status=ALL', null);
      setUsers(data?.data?.user || []);
    } catch (error) {
      console.error(error);
      setLoadError('We could not load the users. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [adminUser]);

  useEffect(() => {
    fetchUsers();
  }, [fetchUsers]);

  /* --------------------------- sidebar preference -------------------------- */

  useEffect(() => {
    setCollapsed(localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true');
    const params = new URLSearchParams(window.location.search);
    const tabFromUrl = params.get('tab');
    // Hiring, onboarding and courses live in the Hiring space now; old
    // links (emails, notifications) are sent on with the rest of their query.
    const moved = tabFromUrl ? MOVED_TO_HIRING[tabFromUrl] : undefined;
    if (moved) {
      params.delete('tab');
      if (!params.get('section') && !params.get('opening'))
        params.set('view', moved);
      router.replace(`${APP_ROUTES.hiring}?${params}`);
      return;
    }
    if (tabFromUrl) setActiveTabId(getAdminTab(tabFromUrl).id);
  }, [router]);

  const toggleCollapsed = () => {
    setCollapsed((previous) => {
      localStorage.setItem(SIDEBAR_STORAGE_KEY, String(!previous));
      return !previous;
    });
  };

  /* -------------------------------- routing -------------------------------- */

  const goToTab = useCallback((tab: AdminTabId) => {
    setActiveTabId(tab);
    setMobileNavOpen(false);
    window.history.replaceState(null, '', `${APP_ROUTES.admin}?tab=${tab}`);
  }, []);

  /* ------------------------------- shortcuts ------------------------------- */

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        isAdmin &&
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === 'k'
      ) {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isAdmin]);

  /* -------------------------------- content -------------------------------- */

  const companyCount = new Set(
    [...workspace.managedCompanies, ...workspace.hiringCompanies].map(
      (c) => c.company.id,
    ),
  ).size;
  const companyCountLabel = `${companyCount} ${companyCount === 1 ? 'company' : 'companies'}`;

  const renderTab = () => {
    switch (activeTab.id) {
      case 'overview':
        return (
          <AdminOverview
            users={users}
            loading={loading}
            onNavigate={goToTab}
            onRefreshUsers={fetchUsers}
          />
        );
      case 'users':
        return (
          <AdminUsers users={users} loading={loading} onRefresh={fetchUsers} />
        );
      case 'notifications':
        return <SendNotifications users={activeUsers} loading={loading} />;
      case 'badges':
        return <AdminBadges />;
      case 'chat-reports':
        return <AdminChatReports />;
      case 'feedback':
        return <AdminFeedback />;
      case 'companies':
        return (
          <AdminCompanies
            users={activeUsers}
            selectedCompanyId={companyId}
            onSelectCompany={selectCompany}
          />
        );
      case 'projects':
        return (
          <AdminProjects
            users={activeUsers}
            selectedCompanyId={companyId}
            onSelectCompany={selectCompany}
            onOpenTasks={(id) => {
              setProjectId(id);
              goToTab('tasks');
            }}
          />
        );
      case 'tasks':
        return (
          <AdminTasks
            users={activeUsers}
            selectedCompanyId={companyId}
            onSelectCompany={selectCompany}
            selectedProjectId={projectId}
            onSelectProject={setProjectId}
          />
        );
      case 'agreements':
        return (
          <AdminAgreements
            selectedCompanyId={companyId}
            onSelectCompany={selectCompany}
          />
        );
      case 'signing-rules':
        return (
          <AdminSigningRules
            selectedCompanyId={companyId}
            onSelectCompany={selectCompany}
          />
        );
      case 'agreement-templates':
        return (
          <AdminAgreementTemplates
            selectedCompanyId={companyId}
            onSelectCompany={selectCompany}
          />
        );
      case 'required-documents':
        return (
          <AdminRequiredDocuments
            selectedCompanyId={companyId}
            onSelectCompany={selectCompany}
          />
        );
      case 'payments':
        return (
          <AdminPayments
            selectedCompanyId={companyId}
            onSelectCompany={selectCompany}
          />
        );
      case 'budget':
        return (
          <AdminBudget
            selectedCompanyId={companyId}
            onSelectCompany={selectCompany}
          />
        );
      case 'claude-usage':
        return (
          <AdminClaudeUsage
            selectedCompanyId={companyId}
            onSelectCompany={selectCompany}
          />
        );
      case 'roles':
        return (
          <AdminRoles
            selectedCompanyId={companyId}
            onSelectCompany={selectCompany}
          />
        );
      default:
        return null;
    }
  };

  /* ------------------------------- navigation ------------------------------ */

  const navigation = (
    <nav className="flex flex-1 flex-col gap-6 overflow-y-auto px-3 py-4">
      {ADMIN_NAV_GROUPS.map((group) => {
        const items = visibleTabs.filter((tab) => tab.group === group);
        if (items.length === 0) return null;
        return (
          <div key={group} className="flex flex-col gap-1">
            {!collapsed && (
              <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-neutral-600">
                {group}
              </p>
            )}
            {items.map((tab) => {
              const isActive = tab.id === activeTab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => goToTab(tab.id)}
                  title={collapsed ? tab.label : undefined}
                  className={cn(
                    'group relative flex h-10 items-center gap-3 rounded-lg px-3 text-sm transition-colors',
                    collapsed && 'justify-center px-0',
                    isActive
                      ? 'bg-white/[0.09] font-medium text-white'
                      : 'text-neutral-400 hover:bg-white/[0.05] hover:text-neutral-100',
                  )}
                >
                  {isActive && (
                    <span className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-white" />
                  )}
                  <Icon name={tab.icon} className="text-[20px]" />
                  {!collapsed && <span className="truncate">{tab.label}</span>}
                </button>
              );
            })}
          </div>
        );
      })}
    </nav>
  );

  const sidebarContent = (
    <>
      <div
        className={cn(
          'flex h-16 shrink-0 items-center gap-3 border-b border-white/[0.07] px-4',
          collapsed && 'justify-center px-0',
        )}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/brand/portal-logo.svg"
          alt="Portal"
          className="size-8 shrink-0 object-contain"
        />
        {!collapsed && (
          <div className="min-w-0">
            <p className="truncate text-xs font-bold tracking-[0.2em] text-white">
              PORTAL
            </p>
            <p className="text-[10px] uppercase tracking-wider text-neutral-500">
              Admin console
            </p>
          </div>
        )}
      </div>

      {navigation}

      <div className="shrink-0 border-t border-white/[0.07] p-3">
        {canHire && (
          <button
            onClick={() => router.push(APP_ROUTES.hiring)}
            className={cn(
              'flex h-10 w-full items-center gap-3 rounded-lg px-3 text-sm text-neutral-400 transition-colors hover:bg-white/[0.05] hover:text-neutral-100',
              collapsed && 'justify-center px-0',
            )}
            title={collapsed ? 'Hiring space' : undefined}
          >
            <Icon name="person_search" className="text-[20px]" />
            {!collapsed && 'Hiring space'}
          </button>
        )}
        <button
          onClick={() => router.push(APP_ROUTES.home)}
          className={cn(
            'flex h-10 w-full items-center gap-3 rounded-lg px-3 text-sm text-neutral-400 transition-colors hover:bg-white/[0.05] hover:text-neutral-100',
            collapsed && 'justify-center px-0',
          )}
          title={collapsed ? 'Back to portal' : undefined}
        >
          <Icon name="arrow_back" className="text-[20px]" />
          {!collapsed && 'Back to portal'}
        </button>
        <button
          onClick={toggleCollapsed}
          className={cn(
            'mt-1 hidden h-10 w-full items-center gap-3 rounded-lg px-3 text-sm text-neutral-500 transition-colors hover:bg-white/[0.05] hover:text-neutral-100 lg:flex',
            collapsed && 'justify-center px-0',
          )}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          <Icon
            name={collapsed ? 'right_panel_close' : 'left_panel_close'}
            className="text-[20px]"
          />
          {!collapsed && 'Collapse'}
        </button>
      </div>
    </>
  );

  /* --------------------------------- render -------------------------------- */

  return (
    <div className="flex h-dvh overflow-hidden bg-neutral-950 text-neutral-100">
      {/* Desktop sidebar */}
      <aside
        className={cn(
          'hidden shrink-0 flex-col border-r border-white/[0.07] bg-neutral-950 transition-[width] duration-200 lg:flex',
          collapsed ? 'w-[72px]' : 'w-64',
        )}
      >
        {sidebarContent}
      </aside>

      {/* Mobile drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            aria-label="Close navigation"
            className="absolute inset-0 bg-black/70 backdrop-blur-sm"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="absolute inset-y-0 left-0 flex w-64 flex-col border-r border-white/[0.07] bg-neutral-950 shadow-2xl animate-in slide-in-from-left">
            {sidebarContent}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="flex h-16 shrink-0 items-center gap-3 border-b border-white/[0.07] bg-neutral-950/80 px-4 backdrop-blur sm:px-6">
          <IconAction
            icon="menu"
            label="Open navigation"
            className="lg:hidden"
            onClick={() => setMobileNavOpen(true)}
          />

          <div className="min-w-0 flex-1">
            <h1 className="truncate text-sm font-semibold text-white">
              {activeTab.title}
            </h1>
            <p className="hidden truncate text-xs text-neutral-500 sm:block">
              {activeTab.description}
            </p>
          </div>

          {isAdmin && (
            <>
              <button
                onClick={() => setPaletteOpen(true)}
                className="hidden h-9 items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 text-xs text-neutral-500 transition-colors hover:border-white/20 hover:text-neutral-300 md:flex"
              >
                <Icon name="search" className="text-[16px]" />
                Search everything
                <kbd className="ml-2 rounded border border-white/10 bg-white/[0.05] px-1.5 py-0.5 text-[10px] text-neutral-400">
                  ⌘K
                </kbd>
              </button>

              <IconAction
                icon="search"
                label="Search"
                className="md:hidden"
                onClick={() => setPaletteOpen(true)}
              />
            </>
          )}

          <IconAction
            icon="refresh"
            label="Refresh data"
            loading={loading}
            onClick={() => {
              fetchUsers();
              workspace.refresh();
            }}
          />

          <div className="flex items-center gap-2 border-l border-white/[0.07] pl-3">
            <div className="hidden text-right sm:block">
              <p className="max-w-[140px] truncate text-xs font-medium text-neutral-200">
                {adminUser?.name || 'Admin'}
              </p>
              <p className="text-[10px] uppercase tracking-wider text-neutral-500">
                {isAdmin
                  ? `${users.length} people · ${workspace.workCompanies.length} companies`
                  : companyCountLabel}
              </p>
            </div>
            <UserAvatar
              src={adminUser?.avatar}
              name={adminUser?.name}
              size={32}
            />
          </div>
        </header>

        {/* Content */}
        <main className="custom-scrollbar flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
            {loadError && TABS_USING_USERS.includes(activeTab.id) && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/20 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
                <span className="flex items-center gap-2">
                  <Icon name="error" className="text-[18px]" />
                  {loadError}
                </span>
                <AdminButton size="sm" icon="refresh" onClick={fetchUsers}>
                  Retry
                </AdminButton>
              </div>
            )}
            {renderTab()}
          </div>
        </main>
      </div>

      {isAdmin && (
        <AdminCommandPalette
          open={paletteOpen}
          onOpenChange={setPaletteOpen}
          users={activeUsers}
          onNavigate={goToTab}
        />
      )}

      <Toaster theme="dark" position="bottom-right" richColors closeButton />
    </div>
  );
};
