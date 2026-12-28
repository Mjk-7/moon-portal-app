'use client';

import { useMediaQuery } from '@mui/material';
import dayjs from 'dayjs';
import Link from 'next/link';
import { useState } from 'react';
import { Toaster } from 'sonner';

import { LoaderScreen } from '@/components/elements/Loaders';
import media from '@/styles/media';
import { APP_ROUTES } from '@/utils/constants/appInfo';
import { useUser } from '@/utils/hooks/useUser';
import { useWorkspace } from '@/utils/hooks/useWorkspace';

import { ToSignSection } from '../Documents/MyDocuments';
import { CompaniesSection } from './CompaniesSection';
import { DailySection } from './DailySection';
import { HolidayReviewCard } from './HolidayReviewCard';
import { InWorkSection } from './InWorkSection';
import { LeaderboardSection } from './LeaderboardSection';
import { OwnerPaymentsSection } from './OwnerPaymentsSection';
import { PaymentsSection } from './PaymentsSection';
import { ProfileSection } from './ProfileSection';
import { ProjectsSection } from './ProjectsSection';
import { ShortcutsSection } from './ShortcutsSection';
import { StartSection } from './StartSection';
import { TasksSection } from './TasksSection';

const today = () => dayjs().format('YYYY-MM-DD');

// On a phone the focus button opens today on its own page.
const useTodaysWorklogLink = () => {
  const isMobile = useMediaQuery(media.largeMobile);
  if (!isMobile) return APP_ROUTES.userWorklogs;
  return `${APP_ROUTES.userWorklogs}/today?logType=dayLog&date=${today()}`;
};

const FocusMode = () => {
  const link = useTodaysWorklogLink();

  return (
    <div className="mt-4 flex w-full flex-col-reverse gap-6 md:mt-0 md:flex-col">
      <div>
        <h4 className="px-4 text-lg font-bold">In Progress Today </h4>
        <InWorkSection visible={true} />
      </div>
      <Link
        className="mx-4 self-stretch rounded-md bg-green-500 px-[30px] py-3 text-center text-sm font-bold uppercase tracking-[4px] text-white hover:bg-green-400"
        href={link}
      >
        <span className="select-none md:mb-0">
          Enter &nbsp; Focus &nbsp; Mode
        </span>
      </Link>
    </div>
  );
};

export const HomePage = () => {
  const { user } = useUser();
  const isTabletOrMore = useMediaQuery(media.moreTablet);
  // The Reimburse shortcut and the payments box open the same claim form.
  const [claiming, setClaiming] = useState(false);
  // In a company, or hired through one they are not a member of.
  const [canClaim, setCanClaim] = useState(false);
  const inCompany = useWorkspace().workCompanies.length > 0 || canClaim;

  if (!user) return <LoaderScreen />;

  return (
    <div className="home_bg flex min-h-screen justify-start scroll-smooth bg-white max-lg:flex-col max-md:flex-col md:pl-4">
      <div className="lg:w-[34%]">
        <ProfileSection user={user} />
        <DailySection user={user} />
        <div className="flex w-full flex-col pb-2 pt-3 md:py-0">
          {!isTabletOrMore && <FocusMode />}
        </div>
        <ShortcutsSection
          onReimburse={inCompany ? () => setClaiming(true) : undefined}
        />
        <HolidayReviewCard user={user} />
        <StartSection />
      </div>
      <div className="grid w-full grid-cols-3 max-sm:grid-cols-1">
        <div className="pt-8">
          <ToSignSection />
          <OwnerPaymentsSection />
          <CompaniesSection />
          <PaymentsSection
            claiming={claiming}
            onClaiming={setClaiming}
            onCanClaim={setCanClaim}
          />
          <ProjectsSection />
          <TasksSection />
        </div>
        <div className="flex w-full flex-col pt-8">
          {isTabletOrMore && <FocusMode />}
        </div>
        <div className="pt-8">
          <LeaderboardSection />
        </div>
      </div>
      <div className="h-24 md:h-[300px]"></div>
      <Toaster />
    </div>
  );
};
