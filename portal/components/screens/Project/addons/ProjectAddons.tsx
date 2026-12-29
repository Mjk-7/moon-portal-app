'use client';

import { useState } from 'react';
import { toast } from 'sonner';

import { ADDON_META, type AddonView } from '@/lib/addons/types';

import { ConfirmDialog } from '../../Admin/shared/AdminUI';
import { errorText } from '../../Admin/Workspace/shared';
import { AddonBox } from './AddonBox';

/** The project's addons, one box each. Leads can connect and remove them. */
export const ProjectAddons = ({
  projectId,
  addons,
  reading,
  isLead,
  onRemove,
}: {
  projectId: string;
  addons: AddonView[];
  /** Ids of the ones whose numbers are being read now. */
  reading: string[];
  isLead: boolean;
  onRemove: (id: string) => Promise<void>;
}) => {
  const [removing, setRemoving] = useState<AddonView | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const remove = async () => {
    if (!removing) return;
    setBusy(true);
    try {
      await onRemove(removing.id);
      setOpen(false);
      toast.success(`${removing.title} removed`);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="mb-3 grid grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))] gap-3">
        {addons.map((addon) => (
          <AddonBox
            key={addon.id}
            addon={addon}
            reading={reading.includes(addon.id)}
            {...(isLead && {
              connectUrl: `/api/projects/${projectId}/addons/${addon.id}/connect`,
              onRemove: () => {
                setRemoving(addon);
                setOpen(true);
              },
            })}
          />
        ))}
      </div>
      {removing && (
        <ConfirmDialog
          autoTheme
          open={open}
          onOpenChange={setOpen}
          title={`Remove ${removing.title}?`}
          message={`The box and the numbers saved for it are deleted from the portal. Nothing changes on ${ADDON_META[removing.type].name}.`}
          confirmLabel="Remove"
          onConfirm={remove}
          loading={busy}
        />
      )}
    </>
  );
};
