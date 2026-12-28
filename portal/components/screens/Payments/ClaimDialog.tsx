'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { longDay, mondayOnOrAfter } from '@/lib/payments/schedule';
import type { ClaimKind, MyPayView } from '@/lib/payments/types';
import { PortalSdk } from '@/utils/services/PortalSdk';

import {
  AdminButton,
  AdminModal,
  DateInput,
  Field,
  Icon,
  NativeSelect,
  Segmented,
  TextInput,
} from '../Admin/shared/AdminUI';
import { errorText } from '../Admin/Workspace/shared';

/*
 * Asking a company for money: a reimbursement with a photo of its bill, or
 * (from My pay) something else. It goes to the company's owners in Admin >
 * Payments; once one approves it, it is paid on the next Monday. Opened from
 * Home (the Reimburse shortcut and the payments box), My pay and Payment
 * history.
 */

const BILL_ACCEPT =
  'image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf';
/** Phones leave the type of a HEIC photo empty. */
const typeOf = (f: File) => {
  if (f.type) return f.type;
  const ext = f.name.split('.').pop()?.toLowerCase();
  return ext === 'heic' || ext === 'heif' ? `image/${ext}` : '';
};
/** Photos a browser can show before they are sent. */
const SHOWN = ['image/jpeg', 'image/png', 'image/webp'];

export const ClaimDialog = ({
  companies,
  today,
  only,
  light,
  autoTheme,
  onClose,
  onDone,
}: {
  /** Where the claim can go; it starts on the one marked `hiring`. */
  companies: Array<{
    companyId: string;
    companyName: string;
    hiring?: boolean;
  }>;
  /** Today in India (YYYY-MM-DD). */
  today: string;
  /** Only this kind, with no switch: a reimbursement from Home. */
  only?: ClaimKind;
  /** The light look, on Home. */
  light?: boolean;
  /** Follow the portal's theme, on a screen marked `auto-theme`. */
  autoTheme?: boolean;
  onClose: () => void;
  onDone: (view: MyPayView) => void;
}) => {
  // The company they were hired through pays them, so it comes first.
  const [companyId, setCompanyId] = useState(
    (companies.find((c) => c.hiring) ?? companies[0])?.companyId ?? '',
  );
  const [kind, setKind] = useState<ClaimKind>(only ?? 'REIMBURSEMENT');
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [spentOn, setSpentOn] = useState('');
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const monday = mondayOnOrAfter(today);
  const billNeeded = kind === 'REIMBURSEMENT';
  const ready =
    !!companyId &&
    !!title.trim() &&
    Number(amount) > 0 &&
    (!billNeeded || !!file);

  // The photo, shown small so the person sees it is the right bill.
  useEffect(() => {
    if (!file || !SHOWN.includes(typeOf(file))) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const send = async () => {
    try {
      let bill = null;
      if (file) {
        setBusy('Uploading the bill…');
        const type = typeOf(file);
        const up = await PortalSdk.postData('/api/me/pay/upload', {
          companyId,
          fileName: file.name,
          fileType: type,
          size: file.size,
        });
        const put = await fetch(up.data.url, {
          method: 'PUT',
          headers: up.data.headers,
          body: file,
        });
        if (!put.ok) throw new Error('The bill did not upload. Try again.');
        bill = { key: up.data.key, name: file.name, type, size: file.size };
      }
      setBusy('Sending…');
      const res = await PortalSdk.postData('/api/me/pay', {
        companyId,
        kind,
        title,
        amount: Number(amount),
        spentOn: spentOn || null,
        note,
        bill,
      });
      toast.success('Sent. The owners have been told.');
      onDone(res?.data);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <AdminModal
      open
      onOpenChange={(open) => !open && onClose()}
      size="sm"
      light={light}
      autoTheme={autoTheme}
      icon="receipt_long"
      title={
        only === 'REIMBURSEMENT' ? 'Claim a reimbursement' : 'Ask for a payment'
      }
      description={`If an owner approves it by ${longDay(monday)}, it is paid that day.`}
      footer={
        <>
          <AdminButton tone="ghost" size="sm" onClick={onClose}>
            Cancel
          </AdminButton>
          <AdminButton
            tone="primary"
            size="sm"
            icon="send"
            disabled={!ready}
            loading={!!busy}
            onClick={send}
          >
            {busy ?? 'Send'}
          </AdminButton>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {companies.length > 1 && (
          <Field label="Company">
            <NativeSelect
              value={companyId}
              onChange={(e) => setCompanyId(e.target.value)}
            >
              {companies.map((c) => (
                <option key={c.companyId} value={c.companyId}>
                  {c.companyName}
                </option>
              ))}
            </NativeSelect>
          </Field>
        )}
        {!only && (
          <Segmented<ClaimKind>
            value={kind}
            onChange={setKind}
            options={[
              {
                value: 'REIMBURSEMENT',
                label: 'Pay me back',
                icon: 'receipt',
              },
              { value: 'OTHER', label: 'Something else', icon: 'payments' },
            ]}
          />
        )}
        <Field
          label={billNeeded ? 'Photo of the bill' : 'Bill'}
          hint={
            billNeeded
              ? 'A photo or PDF of the bill or receipt, under 10 MB. A claim can’t be sent without it.'
              : 'Optional.'
          }
        >
          <input
            ref={fileInput}
            type="file"
            accept={BILL_ACCEPT}
            className="hidden"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            className="flex w-full items-center gap-3 rounded-xl border border-dashed border-white/15 p-3 text-left text-sm text-neutral-300 transition-colors hover:border-white/30 hover:bg-white/[0.03] auto-light:border-black/20 auto-light:text-neutral-700 auto-light:hover:border-black/40 auto-light:hover:bg-black/[0.02]"
          >
            {preview ? (
              // A local preview of the picked photo, not a stored image.
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={preview}
                alt="The bill"
                className="size-14 shrink-0 rounded-lg object-cover ring-1 ring-white/10 auto-light:ring-black/10"
              />
            ) : (
              <span className="flex size-14 shrink-0 items-center justify-center rounded-lg bg-white/[0.05] text-neutral-400 auto-light:bg-black/[0.04] auto-light:text-neutral-500">
                <Icon
                  name={file ? 'description' : 'add_a_photo'}
                  className="text-[24px]"
                />
              </span>
            )}
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">
                {file ? file.name : 'Add a photo or PDF of the bill'}
              </span>
              <span className="block text-xs text-neutral-500">
                {file
                  ? 'Tap to change it'
                  : 'Take a photo on your phone, or pick a file'}
              </span>
            </span>
            {file && (
              <Icon
                name="check_circle"
                className="text-[20px] text-emerald-400 auto-light:text-emerald-600"
              />
            )}
          </button>
        </Field>
        <Field label="What for">
          <TextInput
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={
              billNeeded
                ? 'e.g. Taxi to the client office'
                : 'e.g. Weekend release work'
            }
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Amount (₹)">
            <TextInput
              type="number"
              inputMode="numeric"
              min={1}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="850"
            />
          </Field>
          <Field label="Spent on">
            <DateInput
              value={spentOn}
              max={today}
              onChange={(e) => setSpentOn(e.target.value)}
            />
          </Field>
        </div>
        <Field label="Note" hint="Optional: anything the owner should know.">
          <TextInput value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </AdminModal>
  );
};
