'use client';

import { type FormEvent, useRef, useState } from 'react';
import { toast } from 'sonner';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { readAddonLink } from '@/lib/addons/links';
import { ADDON_META, ADDON_TYPES, type AddonType } from '@/lib/addons/types';

import {
  AdminButton,
  AdminModal,
  Field,
  TextInput,
} from '../../Admin/shared/AdminUI';
import { errorText } from '../../Admin/Workspace/shared';
import { AddonLogo } from './AddonLogo';
import type { NewAddon } from './useAddons';

const EMPTY = { link: '', label: '' };

/**
 * The Add button on the KPI tab: a menu of what can be added, then a short
 * form for its link. Only for the project's leads; the server checks too.
 */
export const AddAddon = ({
  onAdd,
}: {
  onAdd: (addon: NewAddon) => Promise<void>;
}) => {
  /** Picked in the menu; its form opens once the menu is gone. */
  const picked = useRef<AddonType | null>(null);
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<AddonType>('YOUTUBE');
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const meta = ADDON_META[type];

  const start = () => {
    if (!picked.current) return;
    setType(picked.current);
    picked.current = null;
    setForm(EMPTY);
    setError(null);
    setOpen(true);
  };

  const set = (key: keyof typeof EMPTY) => (value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    setError(null);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const wrong = readAddonLink(type, form.link).error;
    if (wrong) return setError(wrong);
    setSaving(true);
    try {
      await onAdd({ type, ...form });
      setOpen(false);
      toast.success(`${meta.name} added`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <AdminButton
            tone="primary"
            size="sm"
            icon="add"
            iconRight="expand_more"
          >
            Add addon
          </AdminButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="min-w-44"
          // Any sooner, and the closing menu takes the focus from the form.
          onCloseAutoFocus={start}
        >
          {ADDON_TYPES.map((key) => (
            <DropdownMenuItem
              key={key}
              onSelect={() => {
                picked.current = key;
              }}
              className="gap-2.5 text-[13px]"
            >
              <AddonLogo type={key} />
              {ADDON_META[key].name}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <AdminModal
        autoTheme
        open={open}
        onOpenChange={(next) => !saving && setOpen(next)}
        title={meta.addTitle}
        description="Its numbers show in a box on this tab, for everyone on the project."
        size="sm"
        footer={
          <>
            <AdminButton
              tone="ghost"
              size="sm"
              onClick={() => setOpen(false)}
              disabled={saving}
            >
              Cancel
            </AdminButton>
            <AdminButton
              tone="primary"
              size="sm"
              type="submit"
              form="addon-form"
              loading={saving}
            >
              Add
            </AdminButton>
          </>
        }
      >
        <form
          id="addon-form"
          onSubmit={submit}
          noValidate
          autoComplete="off"
          className="flex flex-col gap-4"
        >
          <Field
            label={meta.linkLabel}
            htmlFor="addon-link"
            hint={meta.hint}
            error={error}
            required
          >
            <TextInput
              id="addon-link"
              autoFocus
              inputMode="url"
              spellCheck={false}
              placeholder={meta.placeholder}
              value={form.link}
              onChange={(e) => set('link')(e.target.value)}
              aria-invalid={!!error}
            />
          </Field>
          <Field
            label="Name on the box"
            htmlFor="addon-name"
            hint={`Optional. Without one it shows the name from ${meta.name}.`}
          >
            <TextInput
              id="addon-name"
              maxLength={60}
              value={form.label}
              onChange={(e) => set('label')(e.target.value)}
            />
          </Field>
        </form>
      </AdminModal>
    </>
  );
};
