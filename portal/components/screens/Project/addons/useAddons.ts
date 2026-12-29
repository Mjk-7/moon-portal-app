'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';

import {
  type AddonType,
  type AddonView,
  CONNECT_RESULTS,
} from '@/lib/addons/types';
import { PortalSdk } from '@/utils/services/PortalSdk';

/** What the form asks for. */
export type NewAddon = {
  type: AddonType;
  link: string;
  label: string;
};

/**
 * The addons on a project's KPI tab. They show the numbers read last, and
 * the ones that are over an hour old are read again meanwhile.
 */
export const useAddons = (projectId: string) => {
  const base = `/api/projects/${projectId}/addons`;
  /** Null until they are here. */
  const [addons, setAddons] = useState<AddonView[] | null>(null);
  const [failed, setFailed] = useState(false);
  /** The ones whose numbers are being read now. */
  const [reading, setReading] = useState<string[]>([]);

  const change = useCallback(
    (id: string, next: (addon: AddonView) => AddonView) =>
      setAddons((all) => all?.map((a) => (a.id === id ? next(a) : a)) ?? null),
    [],
  );

  const read = useCallback(
    async ({ id }: AddonView) => {
      setReading((ids) => [...ids, id]);
      try {
        const res = await PortalSdk.postData(`${base}/${id}/refresh`, {});
        change(id, () => res.data.addon);
      } catch {
        change(id, (addon) => ({
          ...addon,
          problem: {
            code: 'down',
            message: 'The numbers could not be read just now.',
          },
        }));
      } finally {
        setReading((ids) => ids.filter((x) => x !== id));
      }
    },
    [base, change],
  );

  useEffect(() => {
    let here = true;
    setAddons(null);
    setFailed(false);
    PortalSdk.getData(base, null)
      .then((res) => {
        if (!here) return;
        const all: AddonView[] = res?.data?.addons ?? [];
        setAddons(all);
        all.filter((a) => a.due).forEach(read);
      })
      .catch(() => here && setFailed(true));
    return () => {
      here = false;
    };
  }, [base, read]);

  /** Rejects with what was wrong, for the form to show. */
  const add = async (addon: NewAddon) => {
    const res = await PortalSdk.postData(base, addon);
    const added: AddonView = res.data.addon;
    setAddons((all) => [...(all ?? []), added]);
    if (added.due) read(added);
  };

  const remove = async (id: string) => {
    await PortalSdk.deleteData(`${base}/${id}`, {});
    setAddons((all) => all?.filter((a) => a.id !== id) ?? null);
  };

  return { addons, failed, reading, add, remove };
};

/** Everything else that can come back is an error. */
const TOAST: Record<string, 'success' | 'info'> = {
  connected: 'success',
  requested: 'info',
};

/** Says once how connecting an account went, when it led back to this tab. */
export const useConnectResult = () => {
  const router = useRouter();
  const pathname = usePathname();
  const result = useSearchParams()?.get('addon');

  useEffect(() => {
    if (!result) return;
    const message = Object.entries(CONNECT_RESULTS).find(
      ([key]) => key === result,
    )?.[1];
    if (message)
      toast[TOAST[result] ?? 'error'](message, { id: 'addon-connect' });
    router.replace(`${pathname}?view=kpi`, { scroll: false });
  }, [result, router, pathname]);
};
