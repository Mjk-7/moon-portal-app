'use client';

import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';

import { DocProse } from '@/components/shared/DocProse';
import { fillDocument, MAX_NOTICE_DAYS } from '@/lib/onboarding/documents';
import {
  addDays,
  confirmedTrialPay,
  CURRENCIES,
  DOC_LABEL,
  endedTrialPay,
  formatDay,
  formatMoney,
  joinsInsideTrial,
  OFFER_DOCS,
  todayIst,
  TRIAL_DAYS,
  trialPayFor,
} from '@/lib/onboarding/meta';
import { cn } from '@/lib/utils';
import {
  HIRE_TYPE,
  type ONBOARDING_DOC_KIND,
  ONBOARDING_STEP,
} from '@/models/onboarding';
import { useUser } from '@/utils/hooks/useUser';
import { PortalSdk } from '@/utils/services/PortalSdk';

import {
  AdminButton,
  AdminModal,
  CheckBox,
  DateInput,
  Field,
  Icon,
  NativeSelect,
  Pill,
  Segmented,
  TextArea,
  TextInput,
  UserAvatar,
} from '../shared/AdminUI';
import { errorText } from '../Workspace/shared';
import {
  type BoardData,
  type DocTemplate,
  type Hire,
  pickedDocs,
  previewVariables,
  type ReadyApplicant,
  startingTerms,
  type TermsDraft,
  termsDraftOf,
  termsPayload,
} from './onboardingClient';

/* --------------------------------- shared --------------------------------- */

/** Loads the company's document templates once per dialog. */
const useTemplates = (companyId: string, open: boolean) => {
  const [templates, setTemplates] = useState<DocTemplate[]>([]);
  useEffect(() => {
    if (!open) return;
    PortalSdk.getData(`/api/onboarding/templates?companyId=${companyId}`, null)
      .then((res) => setTemplates(res?.data?.templates ?? []))
      .catch(() => setTemplates([]));
  }, [companyId, open]);
  return templates;
};

/** A white sheet, the way the hire will read it. */
export const Paper = ({
  title,
  body,
  footer,
  className,
}: {
  title?: string;
  body: string;
  footer?: React.ReactNode;
  className?: string;
}) => (
  <div
    className={cn(
      'rounded-xl bg-white px-6 py-7 shadow-xl shadow-black/40 sm:px-9',
      className,
    )}
  >
    {title && (
      <p className="mb-4 text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-400">
        {title}
      </p>
    )}
    <DocProse markdown={body} tone="paper" />
    {footer}
  </div>
);

/** Live documents for the terms being typed, one tab per document. */
const LivePreview = ({
  keys,
  templates,
  vars,
}: {
  /** Template keys (a built-in kind, or "custom:<id>"). */
  keys: string[];
  templates: DocTemplate[];
  vars: Record<string, string>;
}) => {
  const [picked, setPicked] = useState(keys[0]);
  const key = keys.includes(picked) ? picked : keys[0];
  const template = templates.find((t) => t.key === key);
  const label = (k: string) =>
    templates.find((t) => t.key === k)?.label ??
    DOC_LABEL[k as ONBOARDING_DOC_KIND] ??
    'Document';
  return (
    <div className="flex min-h-0 flex-col gap-3">
      {keys.length > 1 && (
        <Segmented
          value={key}
          onChange={setPicked}
          options={keys.map((k) => ({ value: k, label: label(k) }))}
        />
      )}
      <div className="custom-scrollbar max-h-[56vh] overflow-y-auto rounded-xl bg-neutral-800/40 p-3">
        {template ? (
          <Paper
            title={keys.length === 1 ? template.title : undefined}
            body={fillDocument(template.body, vars).replace(/\n{3,}/g, '\n\n')}
            className="text-[13px]"
          />
        ) : (
          <p className="p-6 text-center text-sm text-neutral-500">Loading…</p>
        )}
      </div>
    </div>
  );
};

/** The agreement terms: what their documents are written from. */
export const TermsFields = ({
  board,
  terms,
  onChange,
}: {
  board: BoardData;
  terms: TermsDraft;
  onChange: (terms: TermsDraft) => void;
}) => {
  const set = <K extends keyof TermsDraft>(key: K, value: TermsDraft[K]) =>
    onChange({ ...terms, [key]: value });
  return (
    <div className="flex flex-col gap-4">
      <Field
        label="Hire type"
        hint={`Interns have a ${TRIAL_DAYS.INTERN}-day trial, full-time hires ${TRIAL_DAYS.FULL_TIME} days.`}
      >
        <Segmented
          value={terms.hireType}
          onChange={(v) => set('hireType', v)}
          options={[
            { value: HIRE_TYPE.INTERN, label: 'Intern', icon: 'school' },
            { value: HIRE_TYPE.FULL_TIME, label: 'Full-time', icon: 'work' },
          ]}
        />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Role" required>
          <TextInput
            value={terms.role}
            onChange={(e) => set('role', e.target.value)}
            placeholder="e.g. HR & Administration Intern"
          />
        </Field>
        <Field
          label="Company name"
          required
          hint="As it reads in the agreements."
        >
          <TextInput
            value={terms.companyName}
            onChange={(e) => set('companyName', e.target.value)}
          />
        </Field>
      </div>
      <div className="grid grid-cols-[1fr_96px] gap-3">
        <Field
          label="Monthly pay"
          required
          hint="The Trial Policy works out the trial pay from this."
        >
          <TextInput
            inputMode="numeric"
            value={terms.monthlyPay}
            onChange={(e) =>
              set('monthlyPay', e.target.value.replace(/[^\d]/g, ''))
            }
            placeholder="20000"
          />
        </Field>
        <Field label="Currency">
          <NativeSelect
            value={terms.currency}
            onChange={(e) => set('currency', e.target.value)}
          >
            {CURRENCIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </NativeSelect>
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label="Trial starts"
          hint="Or the day they get access, if later."
        >
          <DateInput
            value={terms.startDate}
            min={todayIst()}
            onChange={(e) => set('startDate', e.target.value)}
          />
        </Field>
        <Field label="Where">
          <TextInput
            value={terms.location}
            onChange={(e) => set('location', e.target.value)}
            placeholder="Remote"
          />
        </Field>
      </div>
      <Field label="First project">
        <NativeSelect
          value={terms.projectId}
          onChange={(e) => set('projectId', e.target.value)}
        >
          <option value="">No project yet</option>
          {board.projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label="Onboarded by"
          hint={`Runs their onboarding and trial, and is their contact. A company owner when empty.${
            board.signatory
              ? ` Their agreements are still signed for the company by ${board.signatory.name}.`
              : ' Their agreements are still signed for the company by an owner.'
          }`}
        >
          <NativeSelect
            value={terms.leadId}
            onChange={(e) => set('leadId', e.target.value)}
          >
            <option value="">A company owner</option>
            {board.people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Buddy" hint="Optional. Can decide the trial too.">
          <NativeSelect
            value={terms.buddyId}
            onChange={(e) => set('buddyId', e.target.value)}
          >
            <option value="">No buddy</option>
            {board.people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>
    </div>
  );
};

const termsProblem = (t: TermsDraft) =>
  !t.role.trim()
    ? 'Add their role.'
    : !t.companyName.trim()
      ? 'Add the company name.'
      : !(Number(t.monthlyPay) > 0)
        ? 'Add their monthly pay.'
        : null;

/* ------------------------------ start a hire ------------------------------ */

/**
 * The documents a hire signs before their access opens: the Trial Policy,
 * the NDA and the company's own, any mix. None ticked: access opens as soon
 * as their details and the terms are in.
 */
const DocumentsPicker = ({
  templates,
  value,
  onChange,
}: {
  templates: DocTemplate[];
  value: string[] | null;
  onChange: (value: string[]) => void;
}) => {
  const options = templates.filter((t) => t.beforeAccess);
  const picked = value ?? [];
  const toggle = (key: string) =>
    onChange(
      options
        .map((t) => t.key)
        .filter((k) => (k === key ? !picked.includes(k) : picked.includes(k))),
    );
  return (
    <Field
      label="Documents to sign before access"
      hint={
        picked.length
          ? 'They sign each one, you countersign, then their portal access opens.'
          : 'None ticked: no agreements. Their portal access opens as soon as their details and the terms are in.'
      }
    >
      {value === null ? (
        <p className="text-xs text-neutral-500">Loading the documents…</p>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          {options.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => toggle(t.key)}
              className={cn(
                'flex items-center gap-3 rounded-xl border p-3 text-left transition-colors',
                picked.includes(t.key)
                  ? 'border-white/30 bg-white/[0.07]'
                  : 'border-white/[0.07] hover:border-white/15',
              )}
            >
              <CheckBox checked={picked.includes(t.key)} size="sm" />
              <span className="min-w-0 flex-1 truncate text-sm text-neutral-100">
                {t.title}
              </span>
              {t.own && <Pill>Yours</Pill>}
            </button>
          ))}
        </div>
      )}
    </Field>
  );
};

/** Ticks the default documents (or the hire's pick) once templates load. */
const usePicked = (
  templates: DocTemplate[],
  open: boolean,
  hire?: Parameters<typeof pickedDocs>[1],
) => {
  const [docs, setDocs] = useState<string[] | null>(null);
  useEffect(() => {
    if (!open) setDocs(null);
  }, [open]);
  useEffect(() => {
    if (open && docs === null && templates.length)
      setDocs(pickedDocs(templates, hire));
  }, [open, docs, templates, hire]);
  return [docs, setDocs] as const;
};

export const StartDialog = ({
  open,
  onOpenChange,
  companyId,
  board,
  preset,
  onStarted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  companyId: string;
  board: BoardData;
  /** An applicant to start with, e.g. from the Hiring tab. */
  preset?: ReadyApplicant | null;
  onStarted: (hire: Hire) => void;
}) => {
  const { user } = useUser();
  const [pick, setPick] = useState<string>('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [withTerms, setWithTerms] = useState(false);
  const templates = useTemplates(companyId, open);
  const [docs, setDocs] = usePicked(templates, open);
  const withAgreements = (docs?.length ?? 1) > 0;
  const [terms, setTerms] = useState<TermsDraft | null>(null);
  const [saving, setSaving] = useState(false);

  const ready = useMemo(() => {
    const list = [...board.readyToOnboard];
    if (preset && !list.some((r) => r.applicationId === preset.applicationId))
      list.unshift(preset);
    return list;
  }, [board.readyToOnboard, preset]);
  const chosen = ready.find((r) => r.applicationId === pick) ?? null;

  useEffect(() => {
    if (!open) return;
    setPick(preset?.applicationId ?? ready[0]?.applicationId ?? 'other');
    setName('');
    setEmail('');
    setWithTerms(false);
    setTerms(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setTerms(
      startingTerms(board, user?.id ?? null, {
        openingTitle: chosen?.openingTitle,
        location: chosen?.location,
        employmentType: chosen?.employmentType,
        projectId: chosen?.projectId,
        hiringLeadId: chosen?.hiringLeadId,
      }),
    );
  }, [open, chosen, board, user?.id]);

  const submit = async () => {
    if (withTerms && terms) {
      const problem = termsProblem(terms);
      if (problem) return toast.error(problem);
    }
    setSaving(true);
    try {
      const res = await PortalSdk.postData('/api/onboarding', {
        companyId,
        ...(chosen
          ? { applicationId: chosen.applicationId }
          : { name: name.trim(), email: email.trim() }),
        terms: withTerms && terms ? termsPayload(terms) : null,
        ...(docs ? { documents: docs } : {}),
      });
      const hire: Hire = res.data.hire;
      if (res.data.emailError)
        toast.warning(
          `Onboarding started, but the email did not go out: ${res.data.emailError}. Copy their link from the panel.`,
        );
      else toast.success(`Sent ${hire.email} their details form`);
      onStarted(hire);
      onOpenChange(false);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminModal
      open={open}
      onOpenChange={onOpenChange}
      title="Start onboarding"
      description="Just an email is enough. They get a form for their name, details and photo, and filling it in makes their Portal account."
      icon="person_add"
      size="lg"
      footer={
        <>
          <AdminButton
            tone="ghost"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </AdminButton>
          <AdminButton
            tone="primary"
            size="sm"
            icon="send"
            loading={saving}
            disabled={!chosen && !email.trim()}
            onClick={submit}
          >
            Send details form
          </AdminButton>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <Field label="Who">
          <div className="grid gap-2 sm:grid-cols-2">
            {ready.map((r) => (
              <button
                key={r.applicationId}
                type="button"
                onClick={() => setPick(r.applicationId)}
                className={cn(
                  'flex items-center gap-3 rounded-xl border p-3 text-left transition-colors',
                  pick === r.applicationId
                    ? 'border-white/30 bg-white/[0.07]'
                    : 'border-white/[0.07] hover:border-white/15',
                )}
              >
                <UserAvatar name={r.name} size={36} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-white">
                    {r.name}
                  </span>
                  <span className="block truncate text-xs text-neutral-500">
                    {r.openingTitle ?? r.email}
                  </span>
                </span>
                <CheckBox checked={pick === r.applicationId} size="sm" />
              </button>
            ))}
            <button
              type="button"
              onClick={() => setPick('other')}
              className={cn(
                'flex items-center gap-3 rounded-xl border border-dashed p-3 text-left transition-colors',
                pick === 'other'
                  ? 'border-white/30 bg-white/[0.07]'
                  : 'border-white/10 hover:border-white/20',
              )}
            >
              <span className="flex size-9 items-center justify-center rounded-full bg-white/[0.06] text-[18px] text-neutral-400">
                <Icon name="person_add" />
              </span>
              <span className="text-sm text-neutral-300">Someone else</span>
            </button>
          </div>
          {ready.length === 0 && (
            <p className="text-xs text-neutral-500">
              Applicants you move to Hired show up here. You can also onboard
              someone who didn’t apply through the portal.
            </p>
          )}
        </Field>

        {pick === 'other' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Email" required>
              <TextInput
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                autoFocus
              />
            </Field>
            <Field label="Name" hint="Optional. They fill it in on the form.">
              <TextInput
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
          </div>
        )}

        <DocumentsPicker
          templates={templates}
          value={docs}
          onChange={setDocs}
        />

        <button
          type="button"
          onClick={() => setWithTerms(!withTerms)}
          className="flex items-start gap-3 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 text-left hover:border-white/15"
        >
          <CheckBox checked={withTerms} className="mt-0.5" />
          <span>
            <span className="block text-sm text-neutral-100">
              Fill in the terms now
            </span>
            <span className="block text-xs text-neutral-500">
              {withAgreements
                ? (docs?.length ?? 0) === 1
                  ? 'Their document then goes out by itself'
                  : 'Their documents then go out by themselves'
                : 'Their portal access then opens by itself'}{' '}
              the moment the form is back. Skip it to do it later.
            </span>
          </span>
        </button>
        {withTerms && terms && (
          <TermsFields board={board} terms={terms} onChange={setTerms} />
        )}
      </div>
    </AdminModal>
  );
};

/* --------------------------- terms and agreements -------------------------- */

export const TermsDialog = ({
  open,
  onOpenChange,
  hire,
  board,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  hire: Hire;
  board: BoardData;
  onSaved: (hire: Hire) => void;
}) => {
  const { user } = useUser();
  const templates = useTemplates(hire.companyId, open);
  const [terms, setTerms] = useState<TermsDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [docs, setDocs] = usePicked(templates, open, hire);
  const withAgreements = (docs?.length ?? 1) > 0;
  const detailsIn = hire.step !== ONBOARDING_STEP.DETAILS;

  useEffect(() => {
    if (!open) return;
    setTerms(
      hire.terms
        ? termsDraftOf(hire.terms)
        : startingTerms(board, user?.id ?? null, {
            openingTitle: hire.openingTitle,
            hiringLeadId: hire.hiringLeadId,
          }),
    );
  }, [open, hire, board, user?.id]);

  if (!terms) return null;
  const vars = previewVariables(board, hire, terms);

  const save = async () => {
    const problem = termsProblem(terms);
    if (problem) return toast.error(problem);
    setSaving(true);
    try {
      const res = await PortalSdk.patchData(`/api/onboarding/${hire.id}`, {
        action: 'terms',
        terms: termsPayload(terms),
        ...(docs ? { documents: docs } : {}),
      });
      if (res.data.emailError)
        toast.warning(
          `Saved, but the email did not go out: ${res.data.emailError}`,
        );
      else
        toast.success(
          !withAgreements
            ? detailsIn
              ? `Opened ${hire.name.split(' ')[0]}'s portal access`
              : 'Saved. Their access opens as soon as the details form is back.'
            : detailsIn
              ? `Sent ${hire.name.split(' ')[0]} ${docs?.length === 1 ? 'a document' : `${docs?.length ?? 0} documents`} to sign`
              : 'Saved. They go out as soon as the details form is back.',
        );
      onSaved(res.data.hire);
      onOpenChange(false);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminModal
      open={open}
      onOpenChange={onOpenChange}
      title={
        !withAgreements
          ? 'Terms and portal access'
          : detailsIn
            ? 'Send the agreements'
            : 'Agreement terms'
      }
      description={
        withAgreements
          ? 'What you fill in here is written into the documents. The preview updates as you type.'
          : 'No agreements: these set their role, project and trial dates.'
      }
      icon="signature"
      size="lg"
      footer={
        <>
          <AdminButton
            tone="ghost"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </AdminButton>
          <AdminButton
            tone="primary"
            size="sm"
            icon={withAgreements ? 'send' : 'key'}
            loading={saving}
            onClick={save}
          >
            {withAgreements
              ? detailsIn
                ? 'Send to sign'
                : 'Save; send after details'
              : detailsIn
                ? 'Open portal access'
                : 'Save; open after details'}
          </AdminButton>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <DocumentsPicker
          templates={templates}
          value={docs}
          onChange={setDocs}
        />
        <div
          className={cn(
            'grid gap-5',
            withAgreements && 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]',
          )}
        >
          <TermsFields board={board} terms={terms} onChange={setTerms} />
          {withAgreements && (
            <LivePreview keys={docs ?? []} templates={templates} vars={vars} />
          )}
        </div>
      </div>
    </AdminModal>
  );
};

/* --------------------------------- trial ---------------------------------- */

export const DecideDialog = ({
  open,
  onOpenChange,
  hire,
  board,
  initial,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  hire: Hire;
  board: BoardData;
  initial: 'ACCEPTED' | 'REJECTED';
  onSaved: (hire: Hire) => void;
}) => {
  const templates = useTemplates(hire.companyId, open);
  const [outcome, setOutcome] = useState(initial);
  const [role, setRole] = useState('');
  const [hireType, setHireType] = useState<HIRE_TYPE>(HIRE_TYPE.FULL_TIME);
  const [pay, setPay] = useState('');
  const [currency, setCurrency] = useState('INR');
  const [joiningDate, setJoiningDate] = useState(() => addDays(todayIst(), 1));
  const [noticeDays, setNoticeDays] = useState(String(MAX_NOTICE_DAYS));
  /**
   * With a joining date inside the trial: pay the trial's days from that
   * date on in the monthly pay, not as trial pay (a clean pay cycle).
   */
  const [trialDaysInPay, setTrialDaysInPay] = useState(false);
  const [offerNote, setOfferNote] = useState('');
  const [note, setNote] = useState('');
  const [notify, setNotify] = useState(true);
  /** Working days they worked, as typed; empty counts from the trial dates. */
  const [daysWorked, setDaysWorked] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setOutcome(initial);
    setDaysWorked('');
    const t = hire.terms;
    setRole(t?.role ?? '');
    setHireType(t?.hireType ?? HIRE_TYPE.FULL_TIME);
    setPay(t ? String(t.monthlyPay) : '');
    setCurrency(t?.currency ?? 'INR');
    // Full membership starts the day after the decision, early or not.
    setJoiningDate(addDays(todayIst(), 1));
    setTrialDaysInPay(false);
    setNoticeDays('15');
    setOfferNote('');
    setNote('');
    setNotify(true);
  }, [open, initial, hire]);

  if (!hire.terms) return null;
  const early = !!hire.trialEndsOn && todayIst() < hire.trialEndsOn;
  const first = hire.name.split(' ')[0];
  const offer = {
    role,
    hireType,
    monthlyPay: Number(pay) || 0,
    currency,
    joiningDate,
    noticeDays: Math.min(MAX_NOTICE_DAYS, Number(noticeDays) || 0),
    note: offerNote,
    trialDaysInPay:
      trialDaysInPay && joinsInsideTrial(joiningDate, hire.trialEndsOn),
  };
  const vars = previewVariables(board, hire, termsDraftOf(hire.terms), offer);
  const trialPay =
    hire.trialPay ??
    trialPayFor(
      hire.terms.monthlyPay,
      hire.terms.hireType,
      hire.terms.currency,
    );
  // A joining date on or before the last trial day: the pay cycle can start
  // there, with the trial's later days paid in the monthly pay.
  const inside = joinsInsideTrial(joiningDate, hire.trialEndsOn);
  const moved = confirmedTrialPay(
    trialPay,
    hire.trialStartsOn,
    hire.trialEndsOn,
    joiningDate,
    true,
    Number(pay) || hire.terms.monthlyPay,
  );
  // The 1st of the month the trial ends in, when the trial crosses into it.
  const monthStart = hire.trialEndsOn
    ? `${hire.trialEndsOn.slice(0, 8)}01`
    : '';
  const canCleanCycle =
    !!monthStart &&
    !!hire.trialStartsOn &&
    monthStart > hire.trialStartsOn &&
    monthStart !== joiningDate;
  const pickJoiningDate = (day: string) => {
    setJoiningDate(day);
    setTrialDaysInPay(joinsInsideTrial(day, hire.trialEndsOn));
  };
  const owed = endedTrialPay(
    hire.trialPay ??
      trialPayFor(
        hire.terms.monthlyPay,
        hire.terms.hireType,
        hire.terms.currency,
      ),
    hire.trialStartsOn,
    hire.trialEndsOn,
    todayIst(),
    daysWorked === '' ? null : Number(daysWorked),
  );

  const save = async () => {
    if (outcome === 'ACCEPTED' && !(offer.monthlyPay > 0))
      return toast.error('Add their monthly pay for the offer.');
    setSaving(true);
    try {
      const res = await PortalSdk.patchData(`/api/onboarding/${hire.id}`, {
        action: 'decide',
        outcome,
        offer: outcome === 'ACCEPTED' ? offer : null,
        note,
        notify,
        ...(outcome === 'REJECTED' && daysWorked !== ''
          ? { daysWorked: owed.daysWorked }
          : {}),
      });
      if (res.data.emailError)
        toast.warning(
          `Done, but the email did not go out: ${res.data.emailError}`,
        );
      else
        toast.success(
          outcome === 'ACCEPTED'
            ? `Sent ${first} their offer`
            : `${first}'s trial has ended and their access is closed`,
        );
      onSaved(res.data.hire);
      onOpenChange(false);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminModal
      open={open}
      onOpenChange={onOpenChange}
      title={`Decide ${first}'s trial`}
      description={
        hire.trialStartsOn
          ? `Trial ${formatDay(hire.trialStartsOn)} to ${formatDay(hire.trialEndsOn)}`
          : undefined
      }
      icon="gavel"
      size={outcome === 'ACCEPTED' ? 'lg' : 'md'}
      footer={
        <>
          <AdminButton
            tone="ghost"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </AdminButton>
          {outcome === 'ACCEPTED' ? (
            <AdminButton
              tone="primary"
              size="sm"
              icon="send"
              loading={saving}
              onClick={save}
            >
              Confirm and send offer
            </AdminButton>
          ) : (
            <AdminButton
              tone="danger"
              size="sm"
              icon="block"
              loading={saving}
              onClick={save}
            >
              End trial and close access
            </AdminButton>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <Segmented
          value={outcome}
          onChange={setOutcome}
          options={[
            { value: 'ACCEPTED', label: 'Confirm', icon: 'verified' },
            { value: 'REJECTED', label: 'End trial', icon: 'block' },
          ]}
        />
        {outcome === 'ACCEPTED' ? (
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
            <div className="flex flex-col gap-4">
              {early && (
                <p className="flex items-start gap-2 rounded-xl border border-sky-500/20 bg-sky-500/10 px-3 py-2 text-xs text-sky-200">
                  <Icon name="bolt" className="mt-0.5 text-[16px]" />
                  Their trial runs until {formatDay(hire.trialEndsOn)}.
                  Confirming now skips the rest of it.
                </p>
              )}
              <p className="text-xs text-neutral-400">
                They get the Offer Letter and Work Agreement to sign
                {board.signatory
                  ? `, countersigned for the company by ${board.signatory.name}`
                  : ''}
                . Their trial is paid in full, as the Trial Policy sets out,
                unless the joining date is set inside the trial.
              </p>
              <Field label="Role">
                <TextInput
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                />
              </Field>
              <Field label="Type">
                <Segmented
                  value={hireType}
                  onChange={setHireType}
                  options={[
                    { value: HIRE_TYPE.INTERN, label: 'Intern' },
                    { value: HIRE_TYPE.FULL_TIME, label: 'Full-time' },
                  ]}
                />
              </Field>
              <div className="grid grid-cols-[1fr_96px] gap-3">
                <Field label="Monthly pay">
                  <TextInput
                    inputMode="numeric"
                    value={pay}
                    onChange={(e) =>
                      setPay(e.target.value.replace(/[^\d]/g, ''))
                    }
                  />
                </Field>
                <Field label="Currency">
                  <NativeSelect
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                  >
                    {CURRENCIES.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </NativeSelect>
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Joining date">
                  <DateInput
                    value={joiningDate}
                    onChange={(e) => pickJoiningDate(e.target.value)}
                  />
                </Field>
                <Field label={`Notice if asked (max ${MAX_NOTICE_DAYS} days)`}>
                  <TextInput
                    inputMode="numeric"
                    value={noticeDays}
                    onChange={(e) =>
                      setNoticeDays(e.target.value.replace(/[^\d]/g, ''))
                    }
                  />
                </Field>
              </div>
              {canCleanCycle && (
                <button
                  type="button"
                  onClick={() => pickJoiningDate(monthStart)}
                  className="-mt-2 flex items-center gap-1.5 self-start text-xs text-sky-300 underline-offset-2 hover:underline"
                >
                  <Icon name="event_repeat" className="text-[15px]" />
                  Clean pay cycle: join from {formatDay(monthStart)}
                </button>
              )}
              {inside && moved.movedDays > 0 && (
                <div className="rounded-xl border border-sky-500/20 bg-sky-500/[0.07] p-3 text-xs text-sky-100">
                  <button
                    type="button"
                    onClick={() => setTrialDaysInPay(!trialDaysInPay)}
                    className="flex items-start gap-2 text-left"
                  >
                    <CheckBox checked={trialDaysInPay} size="sm" />
                    <span>
                      <span className="font-medium">
                        Pay the trial days from {formatDay(moved.movedFrom)} in
                        their monthly pay
                      </span>
                      <span className="mt-1 block leading-relaxed text-sky-200/80">
                        {trialDaysInPay
                          ? `The joining date is inside the trial, so monthly pay runs from it and already pays ${formatMoney(moved.movedAmount, moved.currency)} for ${moved.movedDays} trial working ${moved.movedDays === 1 ? 'day' : 'days'}. Trial pay is ${formatMoney(moved.full, moved.currency)} less that: ${formatMoney(moved.amount, moved.currency)}. With monthly pay up to ${formatDay(moved.through)} they get ${formatMoney(moved.totalThrough, moved.currency)} in all, the same as a trial paid in full with monthly pay from the day after it. The offer letter explains this to them.`
                          : `The joining date is inside the trial. With this off, the trial is paid in full (${formatMoney(moved.full, moved.currency)}) and monthly pay also runs from the joining date, so ${moved.movedDays} working ${moved.movedDays === 1 ? 'day is' : 'days are'} paid twice (${formatMoney(moved.movedAmount, moved.currency)} extra).`}
                      </span>
                    </span>
                  </button>
                </div>
              )}
              <Field label="A line for the offer letter" hint="Optional.">
                <TextArea
                  value={offerNote}
                  onChange={(e) => setOfferNote(e.target.value)}
                  className="min-h-[64px]"
                />
              </Field>
              <Field label="Note for the record" hint="Not sent to them.">
                <TextInput
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </Field>
            </div>
            <LivePreview keys={OFFER_DOCS} templates={templates} vars={vars} />
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="rounded-xl border border-rose-500/20 bg-rose-500/[0.07] p-4 text-sm text-rose-100">
              <p className="font-medium">
                This closes all of {first}’s Portal access now.
              </p>
              <p className="mt-1 text-rose-200/80">
                As the Trial Policy says, they are paid half the trial pay for
                the working days they worked:{' '}
                <span className="font-medium text-rose-100">
                  {formatMoney(owed.amount, owed.currency)}
                </span>{' '}
                for {owed.daysWorked} of {owed.trialWorkingDays} working days.
              </p>
            </div>
            <Field
              label="Working days worked"
              hint={`Counted Monday to Friday from ${formatDay(hire.trialStartsOn)} to yesterday. Change it if that is not right.`}
            >
              <TextInput
                inputMode="numeric"
                value={daysWorked === '' ? String(owed.daysWorked) : daysWorked}
                onChange={(e) =>
                  setDaysWorked(e.target.value.replace(/[^\d]/g, ''))
                }
              />
            </Field>
            <Field label="Why" hint="For the record, not sent to them.">
              <TextArea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className="min-h-[72px]"
              />
            </Field>
            <button
              type="button"
              onClick={() => setNotify(!notify)}
              className="flex items-center gap-2 text-left text-sm text-neutral-300"
            >
              <CheckBox checked={notify} size="sm" />
              Email {first} that the trial has ended, with the trial payment
            </button>
          </div>
        )}
      </div>
    </AdminModal>
  );
};

/* -------------------------------- documents -------------------------------- */

export const DocViewer = ({
  doc,
  onOpenChange,
}: {
  doc: Hire['documents'][number] | null;
  onOpenChange: (open: boolean) => void;
}) => (
  <AdminModal
    open={!!doc}
    onOpenChange={onOpenChange}
    title={doc?.title ?? ''}
    description={
      doc ? `Sent ${new Date(doc.sentAt).toLocaleString()}` : undefined
    }
    icon="description"
    size="lg"
    footer={
      <AdminButton size="sm" icon="print" onClick={() => window.print()}>
        Print
      </AdminButton>
    }
  >
    {doc && (
      <Paper
        body={doc.body}
        footer={
          <div className="mt-8 border-t border-zinc-200 pt-5 text-sm">
            {doc.signature ? (
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <p className="font-[cursive] text-2xl text-zinc-900">
                    {doc.signature.name}
                  </p>
                  <p className="mt-1 text-xs text-zinc-500">
                    Signed {new Date(doc.signature.at).toLocaleString()}
                    {doc.signature.ip ? ` · ${doc.signature.ip}` : ''}
                  </p>
                </div>
                <p className="max-w-[260px] break-all text-[10px] leading-snug text-zinc-400">
                  Fingerprint {doc.hash}
                </p>
              </div>
            ) : (
              <Pill tone="warning" icon="schedule">
                Not signed yet
              </Pill>
            )}
          </div>
        }
      />
    )}
  </AdminModal>
);
