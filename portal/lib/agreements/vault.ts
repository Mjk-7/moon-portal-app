import { strToU8, zipSync } from 'fflate';

import { db } from '@/lib/mongodb/db-client';
import { hiredThrough, hiringCompanyOf } from '@/lib/payments/hiring';
import { personSlips } from '@/lib/payments/me';
import { isAllowedInCompany } from '@/lib/permissions/company';
import type { SessionUser } from '@/lib/permissions/server';
import { getCompanyAccess } from '@/lib/workspace/server';
import {
  type Agreement,
  AGREEMENT_CATEGORY,
  AGREEMENT_STATUS,
  type RequiredDocument,
  SIGNER_STATUS,
} from '@/models/agreements';
import type { Onboarding } from '@/models/onboarding';
import {
  type CompanyMember,
  MEMBER_STATUS,
  type Project,
} from '@/models/workspace';

import { onboardingDocPdf } from './countersign';
import { onboardingTypeKey } from './docTypes';
import {
  companyImports,
  findImport,
  importPdf,
  importView,
  parseImportRef,
} from './imports';
import { canReadOwn } from './mine';
import { pdfFileName } from './pdf';
import {
  appliesTo,
  isSendable,
  meets,
  type RequirementState,
} from './required';
import { sealedPdf } from './seal';
import {
  AgreementError,
  type AgreementView,
  agreementView,
  expireIfDue,
  onboardingRows,
  parseOnboardingRef,
  requireAgreements,
  seesConfidential,
} from './server';
import { getSettings } from './signers';
import { signedReadUrl } from './storage';

/*
 * The document vault: every signed (or out-for-signing) document of a
 * company in one searchable place, each person's file, and exports. Rows
 * marked confidential (pay letters) only reach people with
 * `confidential:read`: HR and owners.
 */

export type VaultRow = AgreementView & {
  /** Everyone in it, for search: names, emails, account ids. */
  people: Array<{ name: string; email: string; userId: string | null }>;
  projectId: string | null;
};

type RowWithBody = VaultRow & { body: string };

async function allRows(
  companyId: string,
  origin: string,
  confidential: boolean,
): Promise<RowWithBody[]> {
  const [agreements, hires, imported] = await Promise.all([
    db.agreement.findMany({
      where: { companyId },
      orderBy: { sentAt: 'desc' },
      take: 2000,
    }) as Promise<Agreement[]>,
    db.onboarding.findMany({
      where: { companyId },
      orderBy: { updatedAt: 'desc' },
      take: 1000,
    }) as Promise<Onboarding[]>,
    companyImports(companyId),
  ]);
  const fresh = await Promise.all(agreements.map(expireIfDue));
  // Letters belong to the person they're for, who doesn't sign them.
  const forIds = Array.from(
    new Set(fresh.map((a) => a.forUserId).filter(Boolean) as string[]),
  );
  const recipients: Array<{ id: string; name?: string; email?: string }> =
    forIds.length
      ? await db.user.findMany({
          where: { id: { in: forIds } },
          select: { id: true, name: true, email: true },
        })
      : [];
  const own = await Promise.all(
    fresh.map(async (a) => {
      const r = recipients.find((u) => u.id === a.forUserId);
      return {
        ...(await agreementView(a, origin)),
        body: a.body,
        projectId: null as string | null,
        recipient: r
          ? { name: r.name || '', email: r.email || '', userId: r.id }
          : (null as VaultRow['people'][number] | null),
      };
    }),
  );
  const onboarding = (await onboardingRows(companyId, origin, hires)).map(
    (r) => ({
      ...r,
      projectId:
        hires.find((o) => r.id.startsWith(`onboarding:${o.id}:`))?.terms
          ?.projectId ?? null,
      recipient: null,
    }),
  );
  const past = imported.map((d) => ({
    ...importView(d),
    body: [d.title, d.note].filter(Boolean).join('\n'),
    projectId: null as string | null,
    recipient: null,
  }));
  return [...own, ...onboarding, ...past]
    .filter((r) => confidential || !r.confidential)
    .map(({ recipient, ...r }) => ({
      ...r,
      people: [
        ...r.signers.map((s) => ({
          name: s.name,
          email: s.email,
          userId: s.userId ?? null,
        })),
        ...(recipient ? [recipient] : []),
      ],
    }))
    .sort((a, b) => String(b.sentAt).localeCompare(String(a.sentAt)));
}

export interface VaultFilters {
  q?: string | null;
  /** A portal account id or an email. */
  person?: string | null;
  type?: string | null;
  status?: string | null;
  /** YYYY-MM-DD, on the day it was sent. */
  from?: string | null;
  to?: string | null;
  projectId?: string | null;
}

export function parseVaultFilters(params: URLSearchParams): VaultFilters {
  const day = (v: string | null) =>
    v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
  return {
    q: params.get('q')?.trim().slice(0, 200) || null,
    person: params.get('person')?.trim().toLowerCase().slice(0, 200) || null,
    type: params.get('type')?.trim().slice(0, 60) || null,
    status: params.get('status')?.trim().slice(0, 20) || null,
    from: day(params.get('from')),
    to: day(params.get('to')),
    projectId: params.get('project')?.trim().slice(0, 40) || null,
  };
}

const involves = (r: VaultRow, person: string) =>
  r.people.some((p) => p.userId === person || p.email.toLowerCase() === person);

async function filterRows(
  rows: RowWithBody[],
  f: VaultFilters,
  companyId: string,
) {
  let team: Set<string> | null = null;
  if (f.projectId) {
    const project: Project | null = await db.project.findFirst({
      where: { id: f.projectId, companyId },
    });
    team = new Set((project?.memberIds as string[] | undefined) ?? []);
  }
  const words = (f.q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((r) => {
    if (f.person && !involves(r, f.person)) return false;
    if (f.type && r.typeKey !== f.type) return false;
    if (f.status) {
      if (f.status === 'WAITING_COMPANY') {
        if (
          r.status !== AGREEMENT_STATUS.SENT ||
          !r.signers.some(
            (s) =>
              s.company &&
              (s.status === SIGNER_STATUS.PENDING ||
                s.status === SIGNER_STATUS.VIEWED),
          )
        )
          return false;
      } else if (f.status === 'CLOSED') {
        if (
          r.status === AGREEMENT_STATUS.SENT ||
          r.status === AGREEMENT_STATUS.COMPLETED
        )
          return false;
      } else if (r.status !== f.status) return false;
    }
    const day = String(r.sentAt).slice(0, 10);
    if (f.from && day < f.from) return false;
    if (f.to && day > f.to) return false;
    if (
      team &&
      r.projectId !== f.projectId &&
      !r.people.some((p) => p.userId && team!.has(p.userId))
    )
      return false;
    if (words.length) {
      const hay = [
        r.title,
        r.typeLabel,
        r.body,
        ...r.people.flatMap((p) => [p.name, p.email]),
      ]
        .join(' \n ')
        .toLowerCase();
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return true;
  });
}

/** Search the vault. */
export async function searchVault(
  actor: SessionUser,
  companyId: string,
  filters: VaultFilters,
  origin: string,
): Promise<VaultRow[]> {
  await requireAgreements(actor, companyId, 'agreements:read');
  const confidential = await seesConfidential(actor, companyId);
  const rows = await filterRows(
    await allRows(companyId, origin, confidential),
    filters,
    companyId,
  );
  return rows.map(({ body: _b, ...r }) => r);
}

/* --------------------------------- people --------------------------------- */

/** Someone hired through the company who isn't a member of it. */
const hiredOnly = (userId: string, companyId: string) =>
  ({
    userId,
    companyId,
    roleKeys: [],
    status: MEMBER_STATUS.ACTIVE,
    hiredOnly: true,
  }) as unknown as CompanyMember;

/**
 * The people a company keeps documents for: its active members, and those
 * hired through it who aren't members of it (lib/payments/hiring), whose
 * agreements and payslips stay with it.
 */
async function documentPeople(companyId: string): Promise<CompanyMember[]> {
  const [members, hired]: [CompanyMember[], Map<string, unknown>] =
    await Promise.all([
      db.companyMember.findMany({
        where: { companyId, status: MEMBER_STATUS.ACTIVE },
      }),
      hiredThrough(companyId),
    ]);
  const inIt = new Set(members.map((m) => m.userId));
  return [
    ...members,
    ...Array.from(hired.keys())
      .filter((userId) => !inIt.has(userId))
      .map((userId) => hiredOnly(userId, companyId)),
  ];
}

/** The company's people, each with how many documents they have. */
export async function vaultPeople(
  actor: SessionUser,
  companyId: string,
  origin: string,
) {
  await requireAgreements(actor, companyId, 'agreements:read');
  const confidential = await seesConfidential(actor, companyId);
  const [rows, members]: [RowWithBody[], CompanyMember[]] = await Promise.all([
    allRows(companyId, origin, confidential),
    documentPeople(companyId),
  ]);
  const users = members.length
    ? await db.user.findMany({
        where: { id: { in: members.map((m) => m.userId) } },
        select: {
          id: true,
          name: true,
          email: true,
          avatar: true,
          positionTitle: true,
          linkedEmails: true,
        },
      })
    : [];
  return members
    .map((m) => {
      const u = users.find((x: { id: string }) => x.id === m.userId);
      if (!u) return null;
      const emails = [u.email, ...(u.linkedEmails ?? [])]
        .filter(Boolean)
        .map((e: string) => e.toLowerCase());
      const mine = rows.filter((r) =>
        r.people.some(
          (p) => p.userId === u.id || emails.includes(p.email.toLowerCase()),
        ),
      );
      return {
        userId: u.id as string,
        name: (u.name as string) || 'Someone',
        email: (u.email as string) ?? null,
        avatar: (u.avatar as string) ?? null,
        title: (m.title as string) || (u.positionTitle as string) || null,
        roleKeys: m.roleKeys ?? [],
        /** False for someone hired through the company, not a member of it. */
        member: !(m as { hiredOnly?: boolean }).hiredOnly,
        signed: mine.filter((r) => r.status === AGREEMENT_STATUS.COMPLETED)
          .length,
        // Out for signing and still waiting on them, not on someone else.
        waiting: mine.filter(
          (r) =>
            r.status === AGREEMENT_STATUS.SENT &&
            r.signers.some(
              (s) =>
                (s.userId === u.id || emails.includes(s.email.toLowerCase())) &&
                !s.signedAt,
            ),
        ).length,
      };
    })
    .filter(<T>(x: T | null): x is T => !!x)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** One person's file: everything they signed or still have to, and gaps. */
export async function personFile(
  actor: SessionUser,
  companyId: string,
  userId: string,
  origin: string,
) {
  await requireAgreements(actor, companyId, 'agreements:read');
  const confidential = await seesConfidential(actor, companyId);
  // Payslips and receipts, for those who see Payments.
  const seesPay = isAllowedInCompany(
    actor,
    await getCompanyAccess(actor.id, companyId),
    'payments:read',
  );
  const user = await db.user.findFirst({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
      avatar: true,
      positionTitle: true,
      linkedEmails: true,
    },
  });
  // A member, now or before, or someone hired through the company.
  const member: CompanyMember | null =
    (await db.companyMember.findFirst({ where: { companyId, userId } })) ??
    ((await hiringCompanyOf(userId))?.companyId === companyId
      ? hiredOnly(userId, companyId)
      : null);
  if (!user || !member)
    throw new AgreementError(404, 'That person isn’t in this company.');
  const emails = [user.email, ...(user.linkedEmails ?? [])]
    .filter(Boolean)
    .map((e: string) => e.toLowerCase());
  const everything = await allRows(companyId, origin, true);
  const theirs = everything.filter((r) =>
    r.people.some(
      (p) => p.userId === userId || emails.includes(p.email.toLowerCase()),
    ),
  );
  const visible = theirs.filter((r) => confidential || !r.confidential);
  const hidden = theirs.length - visible.length;

  // What their roles must have on file, and where each stands.
  const settings = await getSettings(companyId);
  const isThem = (s: VaultRow['signers'][number]) =>
    s.userId === userId || emails.includes(s.email.toLowerCase());
  const requirements = settings.required
    .filter((req) => appliesTo(req, member.roleKeys ?? []))
    .map((req) => {
      const r = requirementState(req, theirs, isThem);
      return {
        id: req.id,
        label: req.label,
        state: r.state,
        // A confidential one only by name for people who can't open it.
        ref: r.row && (confidential || !r.row.confidential) ? r.row.id : null,
        blocking: req.blocking,
        sendable: isSendable(req),
        templateId: req.templateId ?? null,
        rolloutId: req.rolloutId ?? null,
        category: categoryOf(req),
      };
    });
  const missing = requirements
    .filter((r) => r.state === 'missing')
    .map((r) => ({
      key: r.id,
      label: r.label,
      why: `No signed ${r.label} on file.`,
      sendable: r.sendable,
      templateId: r.templateId,
      category: r.category,
    }));
  const waitingOnThem = visible.filter(
    (r) =>
      r.status === AGREEMENT_STATUS.SENT &&
      r.signers.some(
        (s) =>
          (s.userId === userId || emails.includes(s.email.toLowerCase())) &&
          !s.signedAt,
      ),
  );
  return {
    person: {
      userId: user.id as string,
      name: (user.name as string) || 'Someone',
      email: (user.email as string) ?? null,
      avatar: (user.avatar as string) ?? null,
      title: (member.title as string) || (user.positionTitle as string) || null,
      roleKeys: member.roleKeys ?? [],
      joinedAt: (member.joinedAt as string) ?? null,
    },
    documents: visible.map(({ body: _b, ...r }) => r),
    hiddenConfidential: hidden,
    payslips: seesPay ? await personSlips(companyId, userId) : null,
    requirements,
    missing,
    waitingOnThem: waitingOnThem.map((r) => r.id),
  };
}

/* ------------------------------ requirements ------------------------------ */

const categoryOf = (req: RequiredDocument) =>
  req.typeKey &&
  (Object.values(AGREEMENT_CATEGORY) as string[]).includes(req.typeKey)
    ? (req.typeKey as AGREEMENT_CATEGORY)
    : null;

/**
 * Where one requirement stands for one person: signed when a matching
 * document carries their signature (the company's countersignature can still
 * be on its way), waiting when one is out for them, otherwise missing.
 */
function requirementState(
  req: RequiredDocument,
  rows: VaultRow[],
  isThem: (s: VaultRow['signers'][number]) => boolean,
): { state: RequirementState; row: VaultRow | null } {
  const theirs = rows.filter(
    (r) => meets(req, r) && r.signers.some((s) => !s.company && isThem(s)),
  );
  const signed = theirs.find(
    (r) =>
      r.status === AGREEMENT_STATUS.COMPLETED ||
      (r.status === AGREEMENT_STATUS.SENT &&
        r.signers.some((s) => !s.company && isThem(s) && s.signedAt)),
  );
  if (signed) return { state: 'signed', row: signed };
  const open = theirs.find((r) => r.status === AGREEMENT_STATUS.SENT);
  if (open) return { state: 'waiting', row: open };
  return { state: 'missing', row: null };
}

/**
 * Everyone against what their roles must have signed: the checklist of
 * who's missing what.
 */
export async function requiredChecklist(
  actor: SessionUser,
  companyId: string,
  origin: string,
) {
  await requireAgreements(actor, companyId, 'agreements:read');
  const confidential = await seesConfidential(actor, companyId);
  const [settings, rows, members]: [
    Awaited<ReturnType<typeof getSettings>>,
    RowWithBody[],
    CompanyMember[],
  ] = await Promise.all([
    getSettings(companyId),
    allRows(companyId, origin, true),
    // Members only: what a role must sign is set by their role in it.
    db.companyMember.findMany({
      where: { companyId, status: MEMBER_STATUS.ACTIVE },
    }),
  ]);
  const users = members.length
    ? await db.user.findMany({
        where: { id: { in: members.map((m) => m.userId) } },
        select: {
          id: true,
          name: true,
          email: true,
          avatar: true,
          linkedEmails: true,
        },
      })
    : [];
  const people = members
    .map((m) => {
      const u = users.find((x: { id: string }) => x.id === m.userId);
      if (!u) return null;
      const emails = [u.email, ...(u.linkedEmails ?? [])]
        .filter(Boolean)
        .map((e: string) => e.toLowerCase());
      const isThem = (s: VaultRow['signers'][number]) =>
        s.userId === u.id || emails.includes(s.email.toLowerCase());
      const items: Record<
        string,
        { state: RequirementState; ref: string | null } | null
      > = {};
      for (const req of settings.required) {
        if (!appliesTo(req, m.roleKeys ?? [])) {
          items[req.id] = null;
          continue;
        }
        const r = requirementState(req, rows, isThem);
        items[req.id] = {
          state: r.state,
          ref: r.row && (confidential || !r.row.confidential) ? r.row.id : null,
        };
      }
      const states = Object.values(items).filter(Boolean) as Array<{
        state: RequirementState;
      }>;
      return {
        userId: u.id as string,
        name: (u.name as string) || 'Someone',
        email: (u.email as string) ?? null,
        avatar: (u.avatar as string) ?? null,
        roleKeys: m.roleKeys ?? [],
        items,
        missing: states.filter((x) => x.state === 'missing').length,
        waiting: states.filter((x) => x.state === 'waiting').length,
      };
    })
    .filter(<T>(x: T | null): x is T => !!x)
    .sort((a, b) => b.missing - a.missing || a.name.localeCompare(b.name));
  return {
    requirements: settings.required.map((req) => ({
      ...req,
      sendable: isSendable(req),
      category: categoryOf(req),
      signed: people.filter((p) => p.items[req.id]?.state === 'signed').length,
      waiting: people.filter((p) => p.items[req.id]?.state === 'waiting')
        .length,
      missing: people.filter((p) => p.items[req.id]?.state === 'missing')
        .length,
    })),
    people,
  };
}

export type RequiredChecklist = Awaited<ReturnType<typeof requiredChecklist>>;

/* --------------------------------- exports -------------------------------- */

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  // Neutralise spreadsheet formulas, then quote.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

export function vaultCsv(rows: VaultRow[]) {
  const head = [
    'Title',
    'Type',
    'Status',
    'Confidential',
    'Sent',
    'Completed',
    'Signers',
    'Signed by',
    'Waiting on',
    'Reference',
  ];
  const lines = rows.map((r) =>
    [
      r.title,
      r.typeLabel,
      r.status,
      r.confidential ? 'yes' : 'no',
      r.sentAt,
      r.completedAt ?? '',
      r.signers.map((s) => `${s.name} <${s.email}>`).join('; '),
      r.signers
        .filter((s) => s.signedAt)
        .map((s) => s.name)
        .join('; '),
      r.signers
        .filter((s) => !s.signedAt && s.status !== SIGNER_STATUS.DECLINED)
        .map((s) => s.name)
        .join('; '),
      r.id,
    ]
      .map(csvCell)
      .join(','),
  );
  return `\uFEFF${[head.map(csvCell).join(','), ...lines].join('\r\n')}\r\n`;
}

/** The PDF bytes of one row, by its reference. */
export async function pdfForRef(ref: string, origin: string) {
  const imported = parseImportRef(ref);
  if (imported) {
    const d = await findImport(imported);
    const bytes = d ? await importPdf(d) : null;
    return d && bytes ? { title: d.title, bytes, original: true } : null;
  }
  const ob = parseOnboardingRef(ref);
  if (ob) {
    const o: Onboarding | null = await db.onboarding.findFirst({
      where: { id: ob.onboardingId },
    });
    const doc = o?.documents.find((d) => d.id === ob.docId);
    if (!o || !doc?.signature) return null;
    return {
      title: doc.title,
      bytes: await onboardingDocPdf(o, doc),
    };
  }
  const a: Agreement | null = await db.agreement.findFirst({
    where: { id: ref },
  });
  if (!a) return null;
  // The copy as it was issued, so it can be checked on /verify.
  const { bytes, sealed } = await sealedPdf(a, origin);
  return { title: a.title, bytes, sealed };
}

/** Which company a document belongs to, and whether it is confidential. */
async function refInfo(ref: string) {
  const imported = parseImportRef(ref);
  if (imported) {
    const d = await findImport(imported);
    return d
      ? { companyId: d.companyId, confidential: !!d.confidential, ready: true }
      : null;
  }
  const ob = parseOnboardingRef(ref);
  if (ob) {
    const o: Onboarding | null = await db.onboarding.findFirst({
      where: { id: ob.onboardingId },
    });
    const d = o?.documents.find((x) => x.id === ob.docId);
    if (!o || !d) return null;
    const settings = await getSettings(o.companyId);
    return {
      companyId: o.companyId,
      confidential: !!settings.types[onboardingTypeKey(d.kind)]?.confidential,
      ready: !!d.signature,
    };
  }
  if (!/^[a-f0-9]{24}$/i.test(ref)) return null;
  const a: Agreement | null = await db.agreement.findFirst({
    where: { id: ref },
  });
  return a
    ? {
        companyId: a.companyId,
        confidential: !!a.confidential,
        ready: a.status === AGREEMENT_STATUS.COMPLETED,
      }
    : null;
}

/**
 * One document's PDF for someone: the people who signed it, or the team
 * with `agreements:read` (and `confidential:read` for confidential ones).
 */
export async function checkDocumentAccess(actor: SessionUser, ref: string) {
  const info = await refInfo(ref);
  if (!info) throw new AgreementError(404, 'Document not found.');
  if (!(await canReadOwn(actor, ref))) {
    await requireAgreements(actor, info.companyId, 'agreements:read');
    if (info.confidential && !(await seesConfidential(actor, info.companyId)))
      throw new AgreementError(404, 'Document not found.');
  }
  if (!info.ready)
    throw new AgreementError(409, 'The PDF is ready once it is signed.');
  return info;
}

/** An imported PDF, read straight from storage (they can be large). */
export async function importedPdfLink(
  actor: SessionUser,
  ref: string,
  inline: boolean,
) {
  const id = parseImportRef(ref);
  if (!id) return null;
  await checkDocumentAccess(actor, ref);
  const d = await findImport(id);
  if (!d) throw new AgreementError(404, 'Document not found.');
  return signedReadUrl(d.fileKey, d.fileName || `${d.title}.pdf`, inline);
}

export async function documentPdfFor(
  actor: SessionUser,
  ref: string,
  origin: string,
) {
  await checkDocumentAccess(actor, ref);
  const pdf = await pdfForRef(ref, origin);
  if (!pdf) throw new AgreementError(404, 'Document not found.');
  return pdf;
}

export const MAX_ZIP_DOCUMENTS = 150;

/** A zip of the signed PDFs among the rows, with a CSV index. */
export async function vaultZip(rows: VaultRow[], origin: string) {
  const files: Record<string, Uint8Array> = {};
  const done = rows.filter((r) => r.pdfUrl).slice(0, MAX_ZIP_DOCUMENTS);
  const used = new Set<string>();
  for (const r of done) {
    const pdf = await pdfForRef(r.id, origin);
    if (!pdf) continue;
    const who = r.signers
      .filter((s) => !s.company)
      .map((s) => s.name)
      .join(' ')
      .replace(/[^\w\s-]+/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .slice(0, 40);
    let name = `${who ? `${who}-` : ''}${pdfFileName(r.title)}`;
    for (let i = 2; used.has(name); i++)
      name = name.replace(/(-\d+)?\.pdf$/, `-${i}.pdf`);
    used.add(name);
    files[name] = pdf.bytes;
  }
  files['index.csv'] = strToU8(vaultCsv(done));
  return zipSync(files, { level: 6 });
}
