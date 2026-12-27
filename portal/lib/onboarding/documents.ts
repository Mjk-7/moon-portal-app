/*
 * The documents a new hire signs, as editable drafts. Each is Markdown with
 * {{placeholders}} that are filled from the terms the hiring lead enters
 * before sending. A company can reword any of them in Onboarding >
 * Documents; these drafts are what it starts with. Client-safe.
 *
 * These are starting drafts, not legal advice: have them checked by whoever
 * handles the company's legal terms before the first real hire.
 */
import { ONBOARDING_DOC_KIND } from '@/models/onboarding';

/** The most notice a company can ask a hire to work (Work Agreement 12.4). */
export const MAX_NOTICE_DAYS = 15;

export const DOC_PLACEHOLDERS: Array<{ key: string; label: string }> = [
  { key: 'companyName', label: 'Company name' },
  { key: 'hireName', label: 'Their full legal name' },
  { key: 'hireEmail', label: 'Their email' },
  { key: 'hireAddress', label: 'Their address' },
  { key: 'role', label: 'Their role' },
  { key: 'hireType', label: 'Intern or Full-time' },
  { key: 'trialLength', label: 'Trial length, e.g. 2 weeks' },
  { key: 'trialDays', label: 'Trial length in days' },
  { key: 'trialStart', label: 'First trial day' },
  { key: 'trialEnd', label: 'Last trial day' },
  { key: 'monthlyPay', label: 'Monthly pay' },
  { key: 'trialPayFull', label: 'Trial pay, if confirmed' },
  {
    key: 'trialPayHalf',
    label: 'Trial pay, if ended (half, for the whole trial)',
  },
  { key: 'projectName', label: 'First project' },
  { key: 'location', label: 'Where they work' },
  { key: 'contactName', label: 'Hiring manager (or owner)' },
  { key: 'contactRole', label: 'Their contact’s role' },
  { key: 'contactEmail', label: 'Their contact’s email' },
  { key: 'contactPhone', label: 'Their contact’s phone' },
  { key: 'today', label: 'Date sent' },
  { key: 'offerRole', label: 'Role in the offer' },
  { key: 'offerType', label: 'Intern or Full-time, in the offer' },
  { key: 'offerPay', label: 'Monthly pay in the offer' },
  { key: 'joiningDate', label: 'Joining date in the offer' },
  {
    key: 'noticeDays',
    label: 'Most notice the company can ask for, in days (15 at most)',
  },
  { key: 'offerNote', label: 'Extra note in the offer' },
  {
    key: 'trialSettlement',
    label: 'How the trial is paid, in the offer (worked out when it is sent)',
  },
  { key: 'signatoryName', label: 'Who signs for the company (an owner)' },
  { key: 'signatoryRole', label: 'Their role, e.g. Company owner' },
];

export type DocVariables = Record<string, string>;

/** Fills {{placeholders}}; ones without a value are left blank. */
export const fillDocument = (body: string, vars: DocVariables) =>
  body
    .replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key: string) => vars[key] ?? '')
    // Tidy what blank values leave behind: "()", "a ." and "a  b".
    .replace(/ ?\(\s*\)/g, '')
    .replace(/(\S) +([.,;:])(?=\s|$)/gm, '$1$2')
    .replace(/(\S) {2,}(?=\S)/g, '$1 ');

/** Placeholders in a text that the portal doesn't know. */
export const unknownDocPlaceholders = (body: string) => {
  const known = new Set(DOC_PLACEHOLDERS.map((p) => p.key));
  return Array.from(
    new Set(
      Array.from(body.matchAll(/\{\{\s*(\w+)\s*\}\}/g))
        .map((m) => m[1])
        .filter((key) => !known.has(key)),
    ),
  );
};

const TRIAL_POLICY = `# Trial Policy

**{{companyName}}** · {{role}} ({{hireType}})
Prepared for {{hireName}} on {{today}}

## 1. Why there is a trial

Everyone who joins {{companyName}} starts with a short, paid trial, and no one is exempt. It lets both sides check that the skills, output and availability you described during hiring match the work you deliver. If what you promised is what you deliver, there is nothing more to it.

## 2. Your trial

- **Length:** {{trialLength}}, from {{trialStart}} to {{trialEnd}}. If your Portal access opens after {{trialStart}}, the trial starts that day instead and runs for the same number of days.
- **Role:** {{role}}, starting on {{projectName}}.
- **Where:** {{location}}.
- **Your contact:** {{contactName}} ({{contactRole}}), {{contactEmail}} {{contactPhone}}. Ask them anything about this policy or your work.

## 3. What is expected of you

- Write your worklog in the Portal every working day.
- Deliver the work you are given, at the level you described in your application and interviews.
- Be reachable in your agreed working hours, and say early when something blocks you.
- Keep everything you see confidential, as the Non-Disclosure Agreement sets out.

## 4. Pay for the trial

Your trial is paid at your monthly pay of **{{monthlyPay}}**. Two weeks are paid as half a month, and one week as a quarter of a month.

- **If the trial is confirmed**, you are paid **{{trialPayFull}}** for your {{trialLength}}.
- **If the trial ends** because the work you deliver does not match what you told us during hiring, you are paid half of that for the working days you worked: **{{trialPayHalf}}** for the whole {{trialLength}}, shared out over its working days (Monday to Friday) and counted up to the day before it ends.

For example, at ₹20,000 a month, a 2-week trial pays ₹10,000, or ₹5,000 if it ends on its last day. A 1-week trial pays ₹5,000, or ₹2,500 if it ends on its last day. At ₹15,000 a month, a 2-week trial pays ₹7,500, or ₹3,750 across its 10 working days if it ends: ₹375 a working day, so a trial ended after 3 working days pays ₹1,125.

**Why half?** This is our insurance against candidates who misrepresent what they can do. It is nothing to worry about: as long as you are honest about your skills and work ethically, your trial is paid in full.

The trial payment is made after the trial ends, through the company's usual way of paying.

## 5. How the trial ends

By the last trial day, your hiring manager, your buddy or a company owner confirms the trial or ends it. The company may confirm a trial early.

- **Confirmed:** you receive your official offer letter and the agreements for your role. They are explained in your introductory call and course.
- **Ended:** your access to the Portal and to company tools closes the same day, and the trial payment above is made.

## 6. Tools during the trial

You work in the Portal from the first trial day, and you can connect Claude to it from that day too. If the trial ends, your Portal and Claude access close the same day.

## 7. Agreement

By signing, you confirm that you have read this policy and agree to the trial on these terms.
`;

const NDA = `# Non-Disclosure Agreement

Between **{{companyName}}** ("the Company") and **{{hireName}}** ({{hireEmail}}, {{hireAddress}}), who is joining as {{role}} ("you").
Dated {{today}}.

## 1. What is confidential

Confidential Information is anything you learn through your work with the Company that is not public: code, designs, products and plans, clients and their data, prices, finances, people and hiring, passwords and access, and anything marked or clearly meant to be private. It includes what you see in the Portal and in any tool the Company gives you.

## 2. What you agree to

- Use Confidential Information only to do your work for the Company.
- Not share it with anyone outside the Company, and inside it only with people who need it for their work.
- Not copy it to personal accounts, devices or AI tools that the Company has not approved.
- Keep your access to the Portal and other tools to yourself, and tell {{contactName}} at once if you think something was exposed.

## 3. What is not confidential

Information that is already public through no fault of yours, that you knew before joining and can show it, or that you receive from someone else who was free to share it. If the law or a court requires you to disclose something, tell the Company first where you lawfully can.

## 4. Work you create

Work you create for the Company, including code, designs, writing and ideas made during your trial or later work, belongs to the Company once it is paid for. You will help the Company record that ownership if it asks.

## 5. When you leave

When your work with the Company ends, for any reason, return or delete everything that holds Confidential Information and stop using your access. Your duties under this agreement continue for three years after your work ends, and for as long as any trade secret stays secret.

## 6. Breaking this agreement

If you break this agreement, the Company may end your work straight away and seek any remedy the law allows, including an order to stop the disclosure.

## 7. General

This agreement is governed by the laws of India. It applies from the day you sign, during your trial and for the rest of your work with the Company.

Questions about this agreement: {{contactName}} ({{contactRole}}), {{contactEmail}} {{contactPhone}}.
`;

const OFFER_LETTER = `# Offer Letter

**{{companyName}}**
{{today}}

Dear {{hireName}},

Your trial is complete, and we are glad to offer you the role of **{{offerRole}}** at {{companyName}}.

## Your offer

- **Role:** {{offerRole}}
- **Type:** {{offerType}}
- **Joining date:** {{joiningDate}}
- **Monthly pay:** {{offerPay}}
- **Notice period:** not mandatory. Only if the Company requires it, up to {{noticeDays}} days (never more than 15), paid pro rata for the days worked. If the Company ends the engagement on a day, it ends that day with no notice pay. This is a strict policy and is not negotiable, as the Work Agreement sets out
- **Reporting to:** {{contactName}} ({{contactRole}})
- **Where:** {{location}}

{{offerNote}}

{{trialSettlement}}

## What happens next

1. Sign this letter and the Work Agreement that comes with it.
2. {{contactName}} will set up an introductory call to walk you through your role, the company, how we work and how your growth can be facilitated.

This offer is made on the terms of the Work Agreement. Where the two differ, the Work Agreement applies.

Welcome to the team.

{{signatoryName}}
{{signatoryRole}}, {{companyName}}

Your onboarding contact: {{contactName}} ({{contactRole}}), {{contactEmail}} {{contactPhone}}
`;

const WORK_AGREEMENT = `# Work Agreement

This Work Agreement (the "Agreement") is made on {{today}} and takes effect on {{joiningDate}} (the "Effective Date"),

**BY AND BETWEEN**

**{{companyName}}** (hereinafter the "Company", which expression shall include its successors and permitted assigns), of the one part;

**AND**

**{{hireName}}** ({{hireEmail}}, {{hireAddress}}) (hereinafter the "Team Member"), of the other part.

The Company and the Team Member are each a "Party" and together the "Parties".

**WHEREAS** the Team Member has completed a paid trial with the Company; the Company wishes to engage the Team Member, and the Team Member wishes to be engaged, on the terms set out below.

**NOW, THEREFORE**, in consideration of the mutual covenants herein, the Parties agree as follows.

## 1. Definitions and interpretation

1.1 In this Agreement, unless the context otherwise requires:

- **"Confidential Information"** has the meaning given in the Non-Disclosure Agreement.
- **"Non-Disclosure Agreement"** means the Non-Disclosure Agreement signed by the Team Member before the trial.
- **"Notice Period"** means the period of notice, if any, that the Company requires the Team Member to work under clause 12.4, of not more than {{noticeDays}} days and never more than fifteen (15) days.
- **"Offer Letter"** means the Company's offer letter to the Team Member that accompanies this Agreement.
- **"Policies"** means the Company's policies, rules, courses and guidance published in the Portal or otherwise notified to the Team Member, as amended from time to time.
- **"Portal"** means the Company's work portal and the tools connected to it.
- **"Remuneration"** means the monthly pay set out in clause 6.
- **"Work Product"** means all work, in any form, that the Team Member creates, contributes to or receives in the course of, or in connection with, the engagement, whether alone or with others, and whether or not made with artificial intelligence tools, including code, designs, writing, audio, video, data, prompts, workflows, automations, processes, ideas and inventions.

1.2 Headings are for convenience only and do not affect interpretation. "Including" means "including without limitation". A reference to a law includes that law as amended or re-enacted.

## 2. Engagement and role

2.1 The Company engages the Team Member as **{{offerRole}}** with effect from the Effective Date, the engagement being of the following type: {{offerType}}. The Team Member shall report to {{contactName}} or such other person as the Company may designate from time to time.

2.2 The Team Member's work is assigned through tasks and projects in the Portal. The Company may, at its sole discretion and without this amounting to a breach or variation of this Agreement, change the Team Member's duties, title, projects, reporting line and place or manner of work to meet its business needs.

2.3 The Team Member shall work from: {{location}}, or from such other place as the Parties agree.

2.4 This Agreement sets out the whole of the Team Member's entitlements. Nothing in it shall be construed as conferring any benefit, allowance or entitlement that is not expressly stated herein or mandatorily required by applicable law.

## 3. No guaranteed term

3.1 This engagement is not for any fixed or minimum period. **The Company does not guarantee, and shall not be deemed to have guaranteed, engagement for any period of time.**

3.2 Any duration, internship period, roadmap, growth path, conversion to another role, pay revision or other future prospect mentioned at any time, whether orally or in writing, and whether in a job posting, an interview, the Offer Letter, a course, a call or otherwise, is an initiative taken up by the Company and a statement of its present intention only. The Company intends in good faith to fulfil it, but only if and for so long as its budget, business needs and the Team Member's performance permit. No such statement is a promise, warranty, representation or term of this Agreement.

3.3 The Team Member shall have no claim against the Company for damages, compensation or otherwise for the loss of any expected period of engagement or of any such prospect.

## 4. Duties and standards of work

4.1 The Team Member shall, throughout the engagement:

- (a) write a true and complete worklog in the Portal every working day;
- (b) keep their tasks up to date, and tell the Company promptly when something blocks them or a deadline is likely to slip;
- (c) attend the calls they are invited to, and be reachable during their agreed working hours;
- (d) perform their duties diligently, honestly and to the best of their skill, at the level they represented during hiring and the trial;
- (e) comply with all lawful and reasonable directions of the Company, and with the Policies;
- (f) act in the best interests of the Company, and disclose promptly any actual or potential conflict of interest.

4.2 Working hours, working days, holidays and leave are as set out in the Policies or agreed in writing with the Company. Absence that is not approved is unpaid.

4.3 If the Team Member is absent for three (3) consecutive working days without approval and without informing the Company, the Company may treat the Team Member as having abandoned the engagement, which shall take effect as a termination by the Team Member without notice under clause 12.

## 5. Exclusivity and outside work

5.1 During the engagement the Team Member shall not, without the Company's prior written consent, take up any other employment, engagement, freelance work, consultancy or business, whether paid or unpaid, that is for gain or that may interfere with their duties to the Company.

5.2 The Team Member has disclosed to the Company, before signing, every such commitment that they already have. A failure to disclose one is a material breach of this Agreement.

## 6. Remuneration

6.1 The Company shall pay the Team Member **{{offerPay}}** per month, in arrears, through the Company's usual pay cycle and method.

6.2 The Remuneration is inclusive of all work performed. No bonus, incentive, allowance, overtime or other payment is due unless the Company has agreed to it in writing.

6.3 The Remuneration is subject to such deductions and withholdings as applicable law requires. The Team Member is responsible for their own taxes on it, save to the extent the law requires the Company to deduct them.

6.4 The Remuneration is prorated for any part of a pay period that falls outside the engagement, and reduced for unpaid absence.

6.5 Any review or revision of the Remuneration is at the Company's sole discretion. The Team Member has no entitlement to an increment.

6.6 Expenses are reimbursed only where the Company approved them in writing beforehand and the Team Member provides valid bills.

6.7 The Company may set off and deduct from any sum due to the Team Member any amount the Team Member owes the Company, including an overpayment, the value of Company property that is not returned, and any Remuneration paid for days not worked.

## 7. Tools, accounts and artificial intelligence

7.1 The Portal, and every account, licence, subscription, device and tool the Company provides, remains the Company's property or under its control, and shall be used only for the Company's work.

7.2 The Team Member shall keep their credentials to themselves, follow the Company's security instructions, and report at once any loss, misuse or suspected exposure.

7.3 The Team Member shall use only artificial intelligence tools the Company has approved, and shall follow every limit the Company sets on what may be shared with them.

7.4 The Company may, to the extent applicable law permits, access, monitor and review the Company's systems and accounts and anything done or stored on them. The Team Member has no expectation of privacy in them.

## 8. Confidentiality

8.1 The Non-Disclosure Agreement continues in full force and is incorporated into this Agreement by reference.

8.2 Where the Non-Disclosure Agreement and this Agreement differ, the provision that gives the Company the greater protection shall apply.

## 9. Intellectual property

9.1 All Work Product, and all intellectual property rights in it, shall belong to and vest in the Company absolutely from the moment of creation. To the extent any such right does not so vest, the Team Member hereby irrevocably and unconditionally assigns it to the Company, with full title, worldwide and in perpetuity, in consideration of the Remuneration.

9.2 The Parties agree that this assignment shall not lapse or revert for any reason, including non-exercise of the rights by the Company, and that sub-sections (4), (5) and (6) of section 19 of the Copyright Act, 1957 shall not apply to it.

9.3 The Team Member waives, to the fullest extent the law permits, all moral rights in the Work Product, and shall not assert them against the Company or anyone the Company authorises.

9.4 The Team Member shall, during and after the engagement, sign every document and do everything the Company reasonably asks to record, perfect or enforce its rights in the Work Product, and hereby appoints the Company as their attorney to do so in their name if they fail to.

9.5 The Team Member shall not include in any Work Product anything that belongs to a third party, including a former employer or client, or that they have no right to use, and shall tell the Company before using any work of their own that pre-dates the engagement. The Team Member grants the Company a perpetual, irrevocable, worldwide, royalty-free licence to use any such pre-existing work that they include.

9.6 The Team Member shall not publish, show in a portfolio or otherwise use any Work Product outside the Company without the Company's prior written consent.

## 10. Non-solicitation

10.1 During the engagement and for twelve (12) months after it ends, for whatever reason, the Team Member shall not, directly or indirectly, on their own account or for anyone else:

- (a) solicit, or deal with, any client or prospective client of the Company with whom they dealt, or about whom they held Confidential Information, in the twelve (12) months before the engagement ended, for work of a kind the Company provides;
- (b) solicit, engage or encourage to leave any person who works for the Company as an employee, team member, intern or contractor.

## 11. Non-competition

11.1 During the engagement, and to the extent applicable law permits for six (6) months after it ends, the Team Member shall not, directly or indirectly, work for, advise, or hold an interest in any business that competes with the business the Team Member worked on for the Company, in a role similar to their role with the Company.

11.2 The Team Member acknowledges that the restrictions in clauses 10 and 11 are reasonable and necessary to protect the Company's Confidential Information, clients and team, and that the Remuneration is adequate consideration for them.

11.3 If a court holds any such restriction to be unenforceable as drafted, it shall apply with the minimum change needed to make it enforceable.

## 12. Term and termination

12.1 **Term.** This Agreement begins on the Effective Date and continues until it is terminated in accordance with this clause.

12.2 **Notice period: a strict policy.** The notice period terms in this clause 12 are a strict Company policy. **They are not negotiable**, they apply in the same way to every Team Member, and no discussion, message, practice or past case changes them. They can be changed only as clause 15.2 provides.

12.3 **Notice is not mandatory.** Neither Party is required to give or serve a notice period, unless the Company, because of its work or the situation, requires the Team Member to work one under clause 12.4.

12.4 **Notice the Company requires.** When the engagement is ending, whether the Team Member resigns or the Company ends it, the Company may, by written notice, require the Team Member to work for a further period of not more than the Notice Period, and in no case more than fifteen (15) days, to finish or hand over their work. **The maximum notice period is fifteen (15) days.** The Company shall pay the Team Member for that period, calculated pro rata from the Remuneration for the number of days it actually lasts (the monthly Remuneration divided by the number of days in that month, for each day of the period).

12.5 **Resignation by the Team Member.** The Team Member may end the engagement at any time, for any reason, by written notice by email to the person they report to or through the Portal. The engagement ends on the date the Team Member gives in that notice or, where the Company requires a period of notice under clause 12.4, on the last day of that period.

12.6 **Misconduct towards the Team Member.** The Team Member is not required to work any period of notice where extenuating circumstances of misconduct by the Company, or by a person acting on its behalf, towards the Team Member have arisen, including harassment, discrimination, an instruction to act unlawfully, or a sustained failure to pay undisputed Remuneration that is due. In that case the Team Member may end the engagement with immediate effect by written notice that records those circumstances.

12.7 **Exit by the Company.** The Company may end the engagement at any time, with or without assigning a reason, including for budgetary reasons. Where the Company decides to end the engagement on a given day, the engagement ends on that day and that is the end of it: **no notice is given, and no Remuneration is payable for any notice period or in lieu of one, whether or not the Team Member works after that day.** Remuneration is payable only up to and including that last day. The only exception is where the Company instead requires a period of notice under clause 12.4, which it pays as that clause sets out.

12.8 **Required notice not worked.** If the Company has required a period of notice under clause 12.4 and the Team Member does not work it, other than under clause 12.6, no Remuneration is payable for the days not worked, and the Company may withhold any experience or relieving letter until the handover and the return of Company property are complete.

12.9 **Early release.** During a period of notice required under clause 12.4, the Company may release the Team Member on any earlier date, in which case Remuneration is payable only up to the last day worked.

12.10 **Termination for cause.** The Company may end the engagement with immediate effect, without notice or Remuneration in lieu, if the Team Member:

- (a) commits serious misconduct, or any act of dishonesty, fraud or harassment;
- (b) breaches clause 5, 7, 8, 9, 10 or 11, or the Non-Disclosure Agreement;
- (c) is found to have misrepresented their skills, experience, identity or availability during hiring or the trial;
- (d) falsifies a worklog, a task or any record;
- (e) persistently fails to perform their duties, or to follow lawful directions, after a written warning;
- (f) abandons the engagement under clause 4.3;
- (g) acts in a way that brings, or is likely to bring, the Company into disrepute, or is charged with an offence involving dishonesty or moral turpitude.

12.11 **On termination.** When the engagement ends, for whatever reason, the Team Member shall at once stop using the Company's systems, hand over their work and its status, and return or, at the Company's direction, delete all Company property and Confidential Information. The Team Member's access closes on the last day. The final settlement is paid in the Company's usual pay cycle after the handover is complete.

12.12 **No further claim.** Save for Remuneration earned up to the last day, including any period of notice worked and paid under clause 12.4, the Team Member shall have no claim against the Company arising from the ending of the engagement.

12.13 **Survival.** Clauses 6.7, 8, 9, 10, 11, 12.8, 12.11, 12.12, 13, 14 and 16, and any provision that by its nature is meant to survive, continue after this Agreement ends.

## 13. Representations and warranties

13.1 The Team Member represents and warrants that:

- (a) everything they told the Company during hiring and the trial, including about their skills, experience, qualifications and identity, is true and complete;
- (b) they are free to enter into and perform this Agreement, and doing so does not breach any obligation they owe to anyone else;
- (c) they will not use, or bring into the Company, the confidential information or property of any other person;
- (d) they are legally entitled to work for the Company from the place they work.

## 14. Indemnity, remedies and liability

14.1 The Team Member shall indemnify the Company, and keep it indemnified, against all losses, claims, costs and expenses it suffers as a result of the Team Member's breach of clause 8, 9, 10, 11 or 13, or of their fraud, wilful misconduct or gross negligence.

14.2 The Team Member acknowledges that damages may not be an adequate remedy for a breach of clause 8, 9, 10 or 11, and that the Company shall be entitled to injunctive and other equitable relief, without prejudice to any other remedy.

14.3 To the fullest extent the law permits, the Company's total liability to the Team Member under or in connection with this Agreement shall not exceed the Remuneration for fifteen (15) days.

## 15. Policies and changes

15.1 The Company may introduce, amend or withdraw Policies at any time. A Policy binds the Team Member from the time it is published in the Portal or notified to them.

15.2 Any change to the Remuneration, the Notice Period or this Agreement shall be recorded in writing by the Company, which includes an email or a record in the Portal.

## 16. General

16.1 **Entire agreement.** This Agreement, the Offer Letter, the Non-Disclosure Agreement and the Policies are the entire agreement between the Parties about the engagement, and supersede every earlier discussion, representation, job posting, message and understanding, whether oral or written. Where they differ, this Agreement prevails over the Offer Letter and the Policies, subject to clause 8.2.

16.2 **Severability.** If any provision of this Agreement is held invalid or unenforceable, the rest of it remains in force.

16.3 **Waiver.** No failure or delay by the Company in exercising a right is a waiver of it. A waiver is effective only if given in writing.

16.4 **Assignment.** The Company may assign this Agreement to any affiliate or successor. The Team Member may not assign or subcontract any of their rights or duties under it.

16.5 **Notices.** A notice under this Agreement is validly given by email to the address the other Party has on record, or through the Portal.

16.6 **Electronic signature.** This Agreement may be signed electronically, and the Parties agree that such signatures are valid and binding under the Information Technology Act, 2000.

16.7 **Governing law and jurisdiction.** This Agreement is governed by the laws of India. The courts at Vijayawada, Andhra Pradesh shall have exclusive jurisdiction over any dispute arising out of or in connection with it.

16.8 **Acknowledgement.** The Team Member confirms that they have read and understood this Agreement, have had the opportunity to ask questions and to take independent advice, and sign it of their own free will.

**IN WITNESS WHEREOF**, the Parties have signed this Agreement on the dates of their signatures below.

For and on behalf of **{{companyName}}**: {{signatoryName}}, {{signatoryRole}}

The Team Member: {{hireName}}
`;

export const DEFAULT_DOCUMENTS: Record<
  ONBOARDING_DOC_KIND,
  { title: string; body: string }
> = {
  [ONBOARDING_DOC_KIND.TRIAL_POLICY]: {
    title: 'Trial Policy',
    body: TRIAL_POLICY,
  },
  [ONBOARDING_DOC_KIND.NDA]: { title: 'Non-Disclosure Agreement', body: NDA },
  [ONBOARDING_DOC_KIND.OFFER_LETTER]: {
    title: 'Offer Letter',
    body: OFFER_LETTER,
  },
  [ONBOARDING_DOC_KIND.WORK_AGREEMENT]: {
    title: 'Work Agreement',
    body: WORK_AGREEMENT,
  },
  // A company's own document starts from this.
  [ONBOARDING_DOC_KIND.CUSTOM]: {
    title: 'New document',
    body: `This document is between {{companyName}} ("the Company") and {{hireName}} ({{hireEmail}}), joining as {{role}}.

## 1. Purpose

Write what this document covers.

## 2. Terms

- A point they agree to.
- Another point.

Signed on {{today}}.
`,
  },
};

export const MAX_DOC_TITLE = 120;
export const MAX_DOC_BODY = 40000;
