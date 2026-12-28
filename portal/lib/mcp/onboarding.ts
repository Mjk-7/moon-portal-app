import { autoSendOf, autoSendText, courseDays } from '@/lib/courses/meta';
import { courseSendsView, sendCourseToPeople } from '@/lib/courses/sends';
import {
  courseIsReady,
  courseView,
  ensureIntroCourses,
  parseCourseInput,
} from '@/lib/courses/server';
import { db } from '@/lib/mongodb/db-client';
import {
  DOC_PLACEHOLDERS,
  unknownDocPlaceholders,
} from '@/lib/onboarding/documents';
import {
  confirmedTrialPay,
  confirmedTrialPayText,
  endedTrialPay,
  endedTrialPayText,
  formatDay,
  formatMoney,
  HIRE_TYPE_LABEL,
  hireNext,
  OFFER_DOCS,
  STEP_LABEL,
  todayIst,
  trialLength,
  trialPayFor,
} from '@/lib/onboarding/meta';
import {
  agreementKeysFor,
  decideTrial,
  endOnboarding,
  OnboardingError,
  parseOffer,
  parseTerms,
  renderDocuments,
  resendStepEmail,
  sendAgreements,
  startOnboarding,
} from '@/lib/onboarding/server';
import {
  addTemplate,
  findTemplate,
  listTemplates,
  removeTemplate,
  saveTemplate,
} from '@/lib/onboarding/templates';
import { hireView, onboardingBoard } from '@/lib/onboarding/view';
import type { SessionUser } from '@/lib/permissions/server';
import { nowIso } from '@/lib/workspace/server';
import {
  type Course,
  type Onboarding,
  ONBOARDING_STEP,
} from '@/models/onboarding';

import { findCompany } from './hiring';
import { companiesWith, type Tool, ToolError } from './shared';

/*
 * Onboarding through Claude: the same steps as the Onboarding tab. Most
 * hiring managers run hiring from the Claude app, so every step the tab
 * offers has a tool here, with the same rules.
 */

const canHire = async (user: SessionUser) =>
  (await companiesWith(user, 'hiring:read')).size > 0;
const canWriteCourses = async (user: SessionUser) =>
  (await companiesWith(user, 'courses:edit')).size > 0;

const hireLink = (origin: string, o: { id: string; companyId: string }) =>
  `${origin}/hiring?view=onboarding&company=${o.companyId}&hire=${o.id}`;

/** Wraps onboarding errors as answers Claude can act on. */
async function attempt<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof OnboardingError) throw new ToolError(e.message);
    throw e;
  }
}

/** A hire by id, name or email, in the companies where `permission` holds. */
async function findHire(
  user: SessionUser,
  ref: unknown,
  permission: string,
): Promise<Onboarding> {
  const wanted = typeof ref === 'string' ? ref.trim() : '';
  if (!wanted)
    throw new ToolError(
      'Say which hire: their id (from list_new_hires), name or email.',
    );
  const companies = Array.from((await companiesWith(user, permission)).keys());
  if (!companies.length)
    throw new ToolError(`You don't have ${permission} in any company.`);
  const rows: Onboarding[] = await db.onboarding.findMany({
    where: { companyId: { in: companies } },
    orderBy: { updatedAt: 'desc' },
  });
  const lower = wanted.toLowerCase();
  const byId = rows.find((o) => o.id === wanted);
  if (byId) return byId;
  const matches = rows.filter(
    (o) =>
      o.email === lower ||
      o.name.toLowerCase() === lower ||
      o.name.toLowerCase().includes(lower),
  );
  const live = matches.filter(
    (o) => o.step !== ONBOARDING_STEP.ENDED && o.step !== ONBOARDING_STEP.HIRED,
  );
  const pick = live.length ? live : matches;
  if (pick.length === 1) return pick[0];
  if (!pick.length) throw new ToolError(`No hire matches "${wanted}".`);
  throw new ToolError(
    `Several hires match "${wanted}": ${pick
      .map((o) => `${o.name} (${o.email}, ${o.id})`)
      .join('; ')}. Use the id.`,
  );
}

/** One plain line on what a hire is waiting for, and who moves next. */
const nextMove = (o: Onboarding) => hireNext(o).text;

const summary = (o: Onboarding, origin: string) => ({
  id: o.id,
  name: o.name,
  email: o.email,
  step: STEP_LABEL[o.step],
  role: o.terms?.role ?? null,
  hireType: o.terms ? HIRE_TYPE_LABEL[o.terms.hireType] : null,
  next: nextMove(o),
  trial: o.trialStartsOn
    ? `${formatDay(o.trialStartsOn)} to ${formatDay(o.trialEndsOn)}`
    : null,
  url: hireLink(origin, o),
});

const DOCUMENTS_SCHEMA = {
  type: 'array',
  items: { type: 'string' },
  description:
    'The documents to sign before access, by key or title from list_onboarding_documents (e.g. ["NDA"]). Left out: the company\'s defaults. []: none.',
};

const TERMS_SCHEMA = {
  type: 'object',
  description:
    'What the agreements are written from. Ask the person for anything you do not know; never guess pay.',
  properties: {
    companyName: {
      type: 'string',
      description: 'The company name as it reads in the agreements.',
    },
    role: { type: 'string' },
    hireType: {
      type: 'string',
      enum: ['INTERN', 'FULL_TIME'],
      description: 'Interns get a 14-day trial, full-time hires 7.',
    },
    monthlyPay: {
      type: 'number',
      description:
        'Their usual monthly pay; the trial payment is worked out from it.',
    },
    currency: {
      type: 'string',
      description: 'INR (default), USD, EUR, GBP, AED or SGD.',
    },
    startDate: {
      type: 'string',
      description: 'First trial day, YYYY-MM-DD. Access day if later.',
    },
    projectId: { type: 'string', description: 'The project they join first.' },
    location: { type: 'string', description: 'Where they work, e.g. Remote.' },
    leadId: {
      type: 'string',
      description:
        'Their hiring manager (user id). Named in the agreements as their contact; a company owner when empty.',
    },
    buddyId: {
      type: 'string',
      description: 'Optional buddy (user id). Can decide the trial too.',
    },
  },
};

export const ONBOARDING_TOOLS: Tool[] = [
  {
    name: 'list_new_hires',
    title: 'List new hires in onboarding',
    description:
      "New hires going through onboarding (details form, documents to sign, trial, offer), what each is waiting on, and hired applicants whose onboarding hasn't started. Also the company's people and projects, for the terms. Start here.",
    inputSchema: {
      type: 'object',
      properties: {
        company: {
          type: 'string',
          description: 'Company id or name (optional with one company).',
        },
        includeFinished: {
          type: 'boolean',
          description: 'Also hires who are fully hired or ended.',
        },
      },
    },
    annotations: { readOnlyHint: true },
    visible: canHire,
    run: async (user, args, context) => {
      const company = await findCompany(user, args?.company, 'hiring:read');
      const rows: Onboarding[] = await db.onboarding.findMany({
        where: { companyId: company.id },
        orderBy: { updatedAt: 'desc' },
        take: 200,
      });
      const board = await onboardingBoard(company.id);
      const live = rows.filter(
        (o) =>
          args?.includeFinished ||
          (o.step !== ONBOARDING_STEP.ENDED &&
            o.step !== ONBOARDING_STEP.HIRED),
      );
      return {
        company: { id: company.id, name: company.name },
        hires: live.map((o) => summary(o, context.origin)),
        readyToOnboard: board.readyToOnboard,
        people: board.people.map((p) => ({
          id: p!.id,
          name: p!.name,
          title: p!.title,
          isOwner: p!.isOwner,
        })),
        projects: board.projects,
        tab: `${context.origin}/hiring?view=onboarding`,
      };
    },
  },
  {
    name: 'get_new_hire',
    title: 'Get one new hire',
    description:
      'One hire in full: their details, the terms, trial dates and pay, each document with its signature, the decision and the history. Set includeDocuments to read the documents’ text.',
    inputSchema: {
      type: 'object',
      properties: {
        hire: { type: 'string', description: 'Id, name or email.' },
        includeDocuments: { type: 'boolean' },
      },
      required: ['hire'],
    },
    annotations: { readOnlyHint: true },
    visible: canHire,
    run: async (user, args, context) => {
      const o = await findHire(user, args?.hire, 'hiring:read');
      const view = await hireView(o, user, context.origin);
      return {
        ...view,
        next: nextMove(o),
        url: hireLink(context.origin, o),
        documents: view.documents.map((d) => ({
          ...d,
          body: args?.includeDocuments ? d.body : undefined,
        })),
        trialPay: view.trialPay
          ? {
              ...view.trialPay,
              fullText: formatMoney(view.trialPay.full, view.trialPay.currency),
              halfText: formatMoney(view.trialPay.half, view.trialPay.currency),
              ...(o.step === ONBOARDING_STEP.TRIAL && view.trialPay
                ? {
                    ifEndedToday: endedTrialPayText(
                      endedTrialPay(
                        view.trialPay,
                        o.trialStartsOn,
                        o.trialEndsOn,
                      ),
                    ),
                  }
                : {}),
            }
          : null,
      };
    },
  },
  {
    name: 'start_onboarding',
    title: 'Start onboarding a new hire',
    description:
      "Emails a new hire their details form (personal details and a profile photo), which makes their portal account. Use an applicant id from list_new_hires' readyToOnboard (moves them to Hired), or an email (the name is optional; they give it on the form). Pass terms to have their documents go out by themselves as soon as the form is back. documents picks what they sign before access (keys or titles from list_onboarding_documents, e.g. just the NDA); left out, the company's defaults go. An empty list, or withoutAgreements: true, means no documents, so their access opens once the details and terms are in. With documents, access opens only after both the hire and the company have signed. Confirm with the person before calling: it sends an email.",
    inputSchema: {
      type: 'object',
      properties: {
        company: { type: 'string' },
        applicationId: { type: 'string' },
        name: { type: 'string' },
        email: { type: 'string' },
        terms: TERMS_SCHEMA,
        documents: DOCUMENTS_SCHEMA,
        withoutAgreements: {
          type: 'boolean',
          description: 'Onboard without any documents to sign.',
        },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    visible: canHire,
    run: async (user, args, context) =>
      attempt(async () => {
        const company = await findCompany(user, args?.company, 'hiring:edit');
        const { onboarding, emailError } = await startOnboarding(
          user,
          {
            companyId: company.id,
            applicationId: args?.applicationId ?? null,
            name: args?.name ?? null,
            email: args?.email ?? null,
            terms: args?.terms ?? null,
            documents: Array.isArray(args?.documents) ? args.documents : null,
            withoutAgreements: args?.withoutAgreements === true,
          },
          context.origin,
        );
        return { ...summary(onboarding, context.origin), emailError };
      }),
  },
  {
    name: 'send_agreements',
    title: 'Send the agreements to sign',
    description:
      "Fills in the agreement terms and sends the documents to sign before access: the ones in documents (keys or titles from list_onboarding_documents, e.g. only the NDA, or the NDA and a company document), else the ones picked when onboarding started, else the company's defaults. Before the details form is back, the terms are saved and go out by themselves. An empty documents list, or withoutAgreements: true, sends nothing and opens their portal access as soon as their details are in (right away if they already are). Otherwise access opens once the hire has signed and the company has countersigned. Use preview: true first and show the person the documents, the terms and the contact named; send only after they say yes.",
    inputSchema: {
      type: 'object',
      properties: {
        hire: { type: 'string', description: 'Id, name or email.' },
        terms: TERMS_SCHEMA,
        preview: {
          type: 'boolean',
          description: 'Return the documents without saving or sending.',
        },
        documents: DOCUMENTS_SCHEMA,
        withoutAgreements: {
          type: 'boolean',
          description: 'Send no documents and open their access instead.',
        },
      },
      required: ['hire', 'terms'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    visible: canHire,
    run: async (user, args, context) =>
      attempt(async () => {
        const o = await findHire(user, args?.hire, 'hiring:edit');
        if (args?.preview) {
          const terms = await parseTerms(o.companyId, args?.terms ?? {});
          const pay = trialPayFor(
            terms.monthlyPay,
            terms.hireType,
            terms.currency,
          );
          const keys = await agreementKeysFor(o, {
            withoutAgreements:
              typeof args?.withoutAgreements === 'boolean'
                ? args.withoutAgreements
                : undefined,
            documents: Array.isArray(args?.documents) ? args.documents : null,
          });
          const docs = await renderDocuments(o, keys, terms);
          return {
            preview: true,
            ...(keys.length
              ? {}
              : {
                  note: 'No documents: their portal access opens once their details are in.',
                }),
            trialPay: `${formatMoney(pay.full, pay.currency)} for the ${trialLength(terms.hireType)} if confirmed; ${formatMoney(pay.half, pay.currency)} if the trial ends, for the working days worked (written into the Trial Policy)`,
            documents: docs.map((d) => ({ title: d.title, body: d.body })),
          };
        }
        const { onboarding, emailError } = await sendAgreements(
          user,
          o,
          args?.terms ?? {},
          context.origin,
          {
            ...(typeof args?.withoutAgreements === 'boolean'
              ? { withoutAgreements: args.withoutAgreements }
              : {}),
            ...(Array.isArray(args?.documents)
              ? { documents: args.documents }
              : {}),
          },
        );
        return { ...summary(onboarding, context.origin), emailError };
      }),
  },
  {
    name: 'decide_trial',
    title: 'Confirm or end a trial',
    description:
      "Ends a new hire's trial. ACCEPTED sends the offer letter and Work Agreement to sign (a trial can be confirmed early); they already have Claude from the trial. For a clean pay cycle the joining date can be set inside the trial (say the 1st of the month) with offer.trialDaysInPay: monthly pay then runs from that date, and what it already pays for the trial's later working days comes off the trial pay, so the person gets exactly what a trial paid in full and monthly pay from the day after it would come to (the preview's trialPay shows the amounts). REJECTED closes all their portal access, Claude included, and records what the Trial Policy owes for an ended trial: half the trial pay, for the working days (Mon-Fri) they worked from the first trial day to the day before today (e.g. ₹3,750 half pay over a 10-working-day trial, ended after 3 days = ₹1,125). Pass daysWorked to set the days yourself. preview: true with REJECTED returns that amount without ending anything. Only their hiring manager, buddy or a company owner can decide. Use preview: true for the offer first, and get the person's explicit OK before deciding: it can't be undone.",
    inputSchema: {
      type: 'object',
      properties: {
        hire: { type: 'string' },
        outcome: { type: 'string', enum: ['ACCEPTED', 'REJECTED'] },
        offer: {
          type: 'object',
          description: 'For ACCEPTED. Defaults come from the trial terms.',
          properties: {
            role: { type: 'string' },
            hireType: { type: 'string', enum: ['INTERN', 'FULL_TIME'] },
            monthlyPay: { type: 'number' },
            currency: { type: 'string' },
            joiningDate: {
              type: 'string',
              description:
                'YYYY-MM-DD. Defaults to tomorrow. May be a day inside the trial (e.g. the 1st of the month) for a clean pay cycle; see trialDaysInPay.',
            },
            trialDaysInPay: {
              type: 'boolean',
              description:
                "With a joining date inside the trial: monthly pay runs from the joining date, and what it pays for the trial's working days from that date on is taken off the trial pay, so no day is paid twice and the total is the same as a trial paid in full with monthly pay starting the day after it. The offer letter explains it. Without it the trial is paid in full as well as the monthly pay.",
            },
            trialPayThrough: {
              type: 'string',
              description:
                "YYYY-MM-DD, after the trial's last day and before the joining date. When they keep working between the trial and the joining date, the working days (Mon-Fri) up to this day are paid at the trial's daily rate on top of the trial pay, and the offer letter gives the total (a ₹5,000 trial of 10 working days paid through 3 more working days = ₹6,500).",
            },
            trialPayOn: {
              type: 'string',
              description:
                'YYYY-MM-DD. The day the trial pay will be paid; the offer letter says so.',
            },
            noticeDays: {
              type: 'number',
              description:
                'Most notice the company can ask the hire to work, paid pro rata. Default and maximum 15.',
            },
            note: {
              type: 'string',
              description: 'An extra paragraph for the offer letter.',
            },
          },
        },
        note: {
          type: 'string',
          description: 'Why, for the record (not emailed).',
        },
        notify: { type: 'boolean', description: 'Email them (default true).' },
        daysWorked: {
          type: 'number',
          description:
            'REJECTED: working days they worked, when it differs from the count from the trial dates.',
        },
        preview: {
          type: 'boolean',
          description:
            'ACCEPTED: return the offer documents without sending. REJECTED: return the pay owed without ending the trial.',
        },
      },
      required: ['hire', 'outcome'],
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
    visible: canHire,
    run: async (user, args, context) =>
      attempt(async () => {
        const o = await findHire(user, args?.hire, 'hiring:edit');
        if (args?.preview) {
          if (!o.terms)
            throw new ToolError('Preview works once the trial terms exist.');
          if (args?.outcome === 'REJECTED') {
            const owed = endedTrialPay(
              o.trialPay ??
                trialPayFor(
                  o.terms.monthlyPay,
                  o.terms.hireType,
                  o.terms.currency,
                ),
              o.trialStartsOn,
              o.trialEndsOn,
              todayIst(),
              typeof args?.daysWorked === 'number' ? args.daysWorked : null,
            );
            return {
              preview: true,
              owed: { ...owed, text: endedTrialPayText(owed) },
            };
          }
          if (args?.outcome !== 'ACCEPTED')
            throw new ToolError('outcome is ACCEPTED or REJECTED.');
          const offer = parseOffer(args?.offer ?? {}, o.terms, o.trialEndsOn);
          const docs = await renderDocuments(o, OFFER_DOCS, o.terms, offer);
          const settled = confirmedTrialPay(
            o.trialPay ??
              trialPayFor(
                o.terms.monthlyPay,
                o.terms.hireType,
                o.terms.currency,
              ),
            o.trialStartsOn,
            o.trialEndsOn,
            offer.joiningDate,
            offer.trialDaysInPay,
            offer.monthlyPay,
            { through: offer.trialPayThrough, payOn: offer.trialPayOn },
          );
          return {
            preview: true,
            offer,
            trialPay: { ...settled, text: confirmedTrialPayText(settled) },
            documents: docs.map((d) => ({ title: d.title, body: d.body })),
          };
        }
        const { onboarding, emailError } = await decideTrial(
          user,
          o,
          {
            outcome: args?.outcome,
            offer: args?.offer ?? null,
            note: args?.note ?? null,
            notify: args?.notify !== false,
            daysWorked:
              typeof args?.daysWorked === 'number' ? args.daysWorked : null,
          },
          context.origin,
        );
        const d = onboarding.decision;
        return {
          ...summary(onboarding, context.origin),
          decision: d
            ? {
                ...d,
                trialPayDueText: formatMoney(
                  d.trialPayDue,
                  onboarding.trialPay?.currency ||
                    onboarding.terms?.currency ||
                    'INR',
                ),
              }
            : d,
          emailError,
        };
      }),
  },
  {
    name: 'resend_onboarding_email',
    title: 'Send a hire their onboarding email again',
    description:
      'Emails the step they are on again: the details form, the agreements, their sign-in (on trial) or the offer.',
    inputSchema: {
      type: 'object',
      properties: { hire: { type: 'string' } },
      required: ['hire'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    visible: canHire,
    run: async (user, args, context) =>
      attempt(async () => {
        const o = await findHire(user, args?.hire, 'hiring:edit');
        const { onboarding, emailError } = await resendStepEmail(
          user,
          o,
          context.origin,
        );
        return { ...summary(onboarding, context.origin), emailError };
      }),
  },
  {
    name: 'stop_onboarding',
    title: 'Stop onboarding a hire',
    description:
      'Stops onboarding when someone withdraws or declines the offer, and closes any access they have. On trial this ends the trial: half the trial pay is owed for the working days they worked (daysWorked overrides the count). Confirm with the person first.',
    inputSchema: {
      type: 'object',
      properties: {
        hire: { type: 'string' },
        note: { type: 'string' },
        notify: {
          type: 'boolean',
          description: 'On trial: email them (default true).',
        },
        daysWorked: {
          type: 'number',
          description:
            'On trial: working days they worked, to override the count.',
        },
      },
      required: ['hire'],
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
    visible: canHire,
    run: async (user, args, context) =>
      attempt(async () => {
        const o = await findHire(user, args?.hire, 'hiring:edit');
        const { onboarding } = await endOnboarding(
          user,
          o,
          {
            note: args?.note ?? null,
            notify: args?.notify !== false,
            daysWorked:
              typeof args?.daysWorked === 'number' ? args.daysWorked : null,
          },
          context.origin,
        );
        return summary(onboarding, context.origin);
      }),
  },
  {
    name: 'list_onboarding_documents',
    title: 'List onboarding document templates',
    description:
      "The company's onboarding documents as templates (Markdown with {{placeholders}}), and the placeholders they can use. The Trial Policy and NDA, plus any the company added itself, are signed before portal access (beforeAccess); sendByDefault says whether a new hire gets one unless told otherwise. The Offer Letter and Work Agreement go with the offer. Use a document's key (or title) to pick it for a hire or to edit it.",
    inputSchema: {
      type: 'object',
      properties: { company: { type: 'string' } },
    },
    annotations: { readOnlyHint: true },
    visible: canHire,
    run: async (user, args) => {
      const company = await findCompany(user, args?.company, 'hiring:read');
      const all = await listTemplates(company.id);
      return {
        placeholders: DOC_PLACEHOLDERS,
        documents: all.map((t) => ({
          key: t.key,
          label: t.label,
          title: t.title,
          own: t.own,
          custom: t.custom,
          beforeAccess: t.beforeAccess,
          sendByDefault: t.beforeAccess ? t.sendByDefault : undefined,
          body: t.body,
        })),
      };
    },
  },
  {
    name: 'save_onboarding_document',
    title: 'Save an onboarding document template',
    description:
      "Saves the company's wording for one document, adds a new document of its own (leave out document; it is signed before portal access), or removes one (remove: true; a built-in one goes back to its starting draft). sendByDefault sets whether new hires get a before-access document unless told otherwise; a new one starts off unless you set it. Documents already sent keep the text they were sent with. Show the person the change first.",
    inputSchema: {
      type: 'object',
      properties: {
        company: { type: 'string' },
        document: {
          type: 'string',
          description:
            'Key or title from list_onboarding_documents. Leave out to add a new document.',
        },
        title: { type: 'string' },
        body: {
          type: 'string',
          description: 'Markdown with {{placeholders}}.',
        },
        sendByDefault: { type: 'boolean' },
        remove: { type: 'boolean' },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
    visible: canHire,
    run: async (user, args) =>
      attempt(async () => {
        const company = await findCompany(user, args?.company, 'hiring:edit');
        const body = typeof args?.body === 'string' ? args.body : undefined;
        const unknown = body ? unknownDocPlaceholders(body) : [];
        if (unknown.length)
          throw new ToolError(
            `Unknown placeholders: ${unknown.join(', ')}. Use list_onboarding_documents for the list.`,
          );
        const input = {
          title: args?.title,
          body,
          sendByDefault: args?.sendByDefault,
        };
        if (args?.document === undefined || args?.document === null) {
          if (args?.remove) throw new ToolError('Name the document to remove.');
          if (!String(args?.title ?? '').trim() || !body?.trim())
            throw new ToolError('Add a title and the text.');
          const added = await addTemplate(company.id, user.id, input);
          return { added: added.title, key: added.key };
        }
        const found = await findTemplate(company.id, args.document);
        if (!found)
          throw new ToolError(
            'No such document. Use list_onboarding_documents for the list.',
          );
        if (args?.remove) {
          await removeTemplate(company.id, found.key);
          return found.own
            ? { removed: found.title }
            : { reset: `${found.label} is back to the starting draft.` };
        }
        if (input.sendByDefault !== undefined && !found.beforeAccess)
          throw new ToolError(
            `${found.label} always goes with the offer; only documents signed before access can be ticked on or off.`,
          );
        const saved = await saveTemplate(company.id, user.id, found.key, input);
        return {
          saved: saved.title,
          key: saved.key,
          ...(saved.beforeAccess ? { sendByDefault: saved.sendByDefault } : {}),
        };
      }),
  },
  {
    name: 'list_courses',
    title: 'List courses',
    description:
      "A company's courses, with their lessons and sending settings: durationDays (working days to complete it, counting the day it is sent), autoSend (the day it goes out by itself to everyone who reaches it: { stage: TRIAL or HIRED, workingDay }, or null when it is only sent by hand) and roles (the job roles it is for; empty is everyone). Only ready courses are sent by themselves. The two intro courses (introKey portal101: how we work, and ai101: AI 101) go on the first working day of a trial unless their settings say otherwise; the AI 101 email also tells a trial hire that a Claude Pro plan of their own is a must (reimbursed if they are selected). To write a course or change its settings pass its id to save_course; course_sends shows who got it; send_course emails it to people.",
    inputSchema: {
      type: 'object',
      properties: { company: { type: 'string' } },
    },
    annotations: { readOnlyHint: true },
    visible: canWriteCourses,
    run: async (user, args, context) => {
      const company = await findCompany(user, args?.company, 'courses:read');
      await ensureIntroCourses(company.id, user.id);
      const courses: Course[] = await db.course.findMany({
        where: { companyId: company.id },
        orderBy: { createdAt: 'asc' },
      });
      return {
        courses: await Promise.all(
          courses.map(async (c) => ({
            ...(await courseView(c, null)),
            url: `${context.origin}/courses/${c.id}`,
          })),
        ),
      };
    },
  },
  {
    name: 'save_course',
    title: 'Write or update a course',
    description:
      'Creates a course, or with course (an id) replaces its title, description and lessons and changes its sending settings; anything left out stays as it is. Lessons are { id?, title, body } in order, body in Markdown (lessons are pages, like project pages); for a video put <iframe src="https://youtu.be/…"></iframe> on its own line (YouTube, Vimeo, Loom). Keep ids of lessons you keep so progress stays. ready marks the course set up (true) or not (false): only a ready course is sent by itself. Sending settings: durationDays (working days to complete it, default 1: due the day it is sent), autoSend ({ stage: "TRIAL" | "HIRED", workingDay } emails it to everyone on that working day of their trial or of being hired; null turns it off) and roles (job roles it is for, e.g. ["Video Editor"]; an empty list is everyone). Show the person the outline and the settings before saving.',
    inputSchema: {
      type: 'object',
      properties: {
        company: { type: 'string' },
        course: {
          type: 'string',
          description: 'Course id to update; leave out to create.',
        },
        title: { type: 'string' },
        description: { type: 'string' },
        ready: {
          type: 'boolean',
          description:
            'Set up and fine to send to new hires. Leave out to keep it as is.',
        },
        lessons: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              title: { type: 'string' },
              body: { type: 'string' },
            },
            required: ['title', 'body'],
          },
        },
        durationDays: {
          type: 'number',
          description:
            'Working days to complete it, counting the day it is sent (1 to 60). 1 is due the same day.',
        },
        autoSend: {
          type: ['object', 'null'],
          description:
            'The day it is emailed by itself to everyone who reaches it, or null to send it only by hand.',
          properties: {
            stage: { type: 'string', enum: ['TRIAL', 'HIRED'] },
            workingDay: {
              type: 'number',
              description:
                '1 is the first working day of the trial, or of being hired.',
            },
          },
          required: ['stage', 'workingDay'],
        },
        roles: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Job roles the automatic send is for, as written on people (course_sends lists them). Empty is everyone.',
        },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    visible: canWriteCourses,
    run: async (user, args, context) => {
      const company = await findCompany(user, args?.company, 'courses:edit');
      const input: Record<string, unknown> = {};
      for (const key of [
        'title',
        'description',
        'lessons',
        'ready',
        'durationDays',
        'autoSend',
        'roles',
      ])
        if (args?.[key] !== undefined) input[key] = args[key];
      const { data, error } = parseCourseInput(input);
      if (error) throw new ToolError(error);
      const now = nowIso();
      let course: Course;
      if (args?.course) {
        const found: Course | null = await db.course.findFirst({
          where: { id: args.course, companyId: company.id },
        });
        if (!found) throw new ToolError('No such course in this company.');
        course = await db.course.update({
          where: { id: found.id },
          data: { ...data, updatedById: user.id, updatedAt: now },
        });
      } else {
        if (!data.title) throw new ToolError('Give the course a title.');
        course = await db.course.create({
          data: {
            companyId: company.id,
            title: data.title,
            description: data.description ?? null,
            isIntro: false,
            ...(typeof data.ready === 'boolean' ? { ready: data.ready } : {}),
            lessons: data.lessons ?? [],
            ...(data.durationDays ? { durationDays: data.durationDays } : {}),
            ...(data.autoSend !== undefined ? { autoSend: data.autoSend } : {}),
            ...(data.roles ? { roles: data.roles } : {}),
            createdById: user.id,
            updatedById: user.id,
            createdAt: now,
            updatedAt: now,
          },
        });
      }
      return {
        id: course.id,
        title: course.title,
        lessons: (course.lessons ?? []).length,
        ready: courseIsReady(course),
        durationDays: courseDays(course),
        autoSend: autoSendOf(course),
        sends: autoSendText(autoSendOf(course)),
        roles: course.roles ?? [],
        url: `${context.origin}/courses/${course.id}`,
      };
    },
  },
  {
    name: 'course_sends',
    title: 'Who a course was sent to',
    description:
      'For one course: everyone it was emailed to (by its automatic send or by a person), when, the day it is due, how many lessons each has done and whether it is overdue; the people it can be sent to (active members of the company, with their job role, whether they are in a trial and whether they already got or completed it); and the job roles its settings can pick from.',
    inputSchema: {
      type: 'object',
      properties: {
        company: { type: 'string' },
        course: { type: 'string', description: 'Course id.' },
      },
      required: ['course'],
    },
    annotations: { readOnlyHint: true },
    visible: canWriteCourses,
    run: async (user, args) => {
      const company = await findCompany(user, args?.company, 'courses:edit');
      const course: Course | null = await db.course.findFirst({
        where: { id: String(args?.course ?? ''), companyId: company.id },
      });
      if (!course) throw new ToolError('No such course in this company.');
      const view = await courseSendsView(course);
      return {
        course: course.title,
        settings: {
          durationDays: courseDays(course),
          autoSend: autoSendOf(course),
          sends: autoSendText(autoSendOf(course)),
          roles: course.roles ?? [],
        },
        dueIfSentToday: view.defaultDueOn,
        sentTo: view.sends,
        people: view.people.map(({ avatar: _avatar, ...p }) => p),
        roleOptions: view.roleOptions,
      };
    },
  },
  {
    name: 'send_course',
    title: 'Send a course to people',
    description:
      "Emails a course to people in the company now: what it covers, its lessons, the time to complete it and the day it is due, with a button to open it. `to` lists user ids, emails or exact names from course_sends (anyone active in the company, in a trial or a member, whatever roles the course is for). The due date is the course's time to complete counted from today unless dueOn (YYYY-MM-DD) is given. note adds a line from the sender. Each send is recorded, and written on the person's onboarding timeline when they have one. It sends real email: say who it goes to and the due date, and get the person's OK first.",
    inputSchema: {
      type: 'object',
      properties: {
        company: { type: 'string' },
        course: { type: 'string', description: 'Course id.' },
        to: {
          type: 'array',
          items: { type: 'string' },
          description: 'User ids, emails or exact names.',
        },
        dueOn: { type: 'string', description: 'YYYY-MM-DD; today or later.' },
        note: { type: 'string' },
      },
      required: ['course', 'to'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    visible: canWriteCourses,
    run: (user, args, context) =>
      attempt(async () => {
        const company = await findCompany(user, args?.company, 'courses:edit');
        const course: Course | null = await db.course.findFirst({
          where: { id: String(args?.course ?? ''), companyId: company.id },
        });
        if (!course) throw new ToolError('No such course in this company.');
        const view = await courseSendsView(course);
        const wanted: string[] = Array.isArray(args?.to)
          ? args.to.filter((v: unknown) => typeof v === 'string' && v.trim())
          : [];
        if (!wanted.length) throw new ToolError('Say who to send it to.');
        const userIds = wanted.map((raw) => {
          const key = raw.trim().toLowerCase();
          const found = view.people.filter(
            (p) =>
              p.userId === raw.trim() ||
              p.email?.toLowerCase() === key ||
              p.name.toLowerCase() === key,
          );
          if (found.length !== 1)
            throw new ToolError(
              found.length
                ? `More than one person is called "${raw}". Use their user id or email.`
                : `"${raw}" is not an active member of ${company.name}. course_sends lists who it can go to.`,
            );
          return found[0].userId;
        });
        const sent = await sendCourseToPeople(
          user,
          course,
          { userIds, dueOn: args?.dueOn, note: args?.note },
          context.origin,
        );
        return {
          course: course.title,
          dueOn: sent.dueOn,
          results: sent.results.map(({ userId: _userId, ...r }) => r),
        };
      }),
  },
];
