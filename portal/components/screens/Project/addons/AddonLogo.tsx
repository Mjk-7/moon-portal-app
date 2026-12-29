import { Github, Instagram, type LucideIcon, Youtube } from 'lucide-react';

import type { AddonType } from '@/lib/addons/types';
import { cn } from '@/lib/utils';

const LOGOS: Record<AddonType, { Logo: LucideIcon; color: string }> = {
  YOUTUBE: { Logo: Youtube, color: 'text-red-500 auto-light:text-red-600' },
  GITHUB: {
    Logo: Github,
    color: 'text-neutral-200 auto-light:text-neutral-800',
  },
  INSTAGRAM: {
    Logo: Instagram,
    color: 'text-pink-400 auto-light:text-pink-600',
  },
};

/** The logo of the service an addon reads. */
export const AddonLogo = ({
  type,
  className,
}: {
  type: AddonType;
  className?: string;
}) => {
  const { Logo, color } = LOGOS[type];
  return (
    <Logo aria-hidden className={cn('size-4 shrink-0', color, className)} />
  );
};
