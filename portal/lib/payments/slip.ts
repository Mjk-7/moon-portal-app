import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, type PDFFont, type PDFPage, rgb } from 'pdf-lib';

import { NOTO_SANS_BOLD, NOTO_SANS_REGULAR } from '@/lib/agreements/pdfFonts';
import {
  fromHeader,
  isResendConfigured,
  sendEmail,
  senderAddress,
} from '@/lib/email/resend';
import { db } from '@/lib/mongodb/db-client';

import { longDay } from './schedule';
import {
  collections,
  nowIso,
  type PaymentDoc,
  slipNumber,
  type SlipSnapshot,
} from './store';
import {
  formatAmount,
  LINE_LABEL,
  type LineKind,
  METHOD_LABEL,
  PAYER_NAME,
  payToText,
  signedAmount,
  slipTitle,
} from './types';

/*
 * Payslips and receipts. When a payment is marked paid, what the payslip
 * needs beyond the payment (the person as they were that day, where it was
 * paid to, pay so far this financial year) is frozen on it as `slip`, the
 * PDF is made from the two and emailed to the person. The PDF is made again
 * from the same record whenever it is opened, so it never changes. Pay and
 * trial pay get a payslip; claims and one-off payments a receipt.
 *
 * Every one is from The Moon Devs (PAYER_NAME), whichever company the
 * person works in: the PDF and the email never name that company. That holds
 * for a slip frozen under another name too, when it is opened again.
 */

/* ------------------------------- the record ------------------------------- */

/** The first day of the Indian financial year (1 April) a day falls in. */
export const fyStart = (day: string) => {
  const y = Number(day.slice(0, 4));
  return Number(day.slice(5, 7)) >= 4 ? `${y}-04-01` : `${y - 1}-04-01`;
};

const PAY_KINDS = ['SALARY', 'TRIAL'];

/** What the slip says beyond the payment, as things are now. */
export async function slipSnapshot(p: PaymentDoc): Promise<SlipSnapshot> {
  const { payments, banks } = await collections();
  const [user, member, hire, bank] = await Promise.all([
    p.userId
      ? db.user.findFirst({
          where: { id: p.userId },
          select: { name: true, email: true, positionTitle: true },
        })
      : null,
    p.userId
      ? db.companyMember.findFirst({
          where: { companyId: p.companyId, userId: p.userId },
        })
      : null,
    p.userId
      ? db.onboarding.findFirst({
          where: { companyId: p.companyId, userId: p.userId },
        })
      : p.onboardingId
        ? db.onboarding.findFirst({ where: { id: p.onboardingId } })
        : null,
    p.userId ? banks.findOne({ _id: p.userId }) : null,
  ]);
  const paidOn = p.paid?.on ?? p.dueOn;
  let yearToDate: SlipSnapshot['yearToDate'] = null;
  if (p.userId && PAY_KINDS.includes(p.kind)) {
    const from = fyStart(paidOn);
    // One payer, so pay from every company they work in counts.
    const paid = await payments
      .find({
        userId: p.userId,
        kind: { $in: PAY_KINDS as PaymentDoc['kind'][] },
        status: 'PAID',
        'paid.on': { $gte: from, $lte: paidOn },
      })
      .toArray();
    const total = paid.reduce((s, x) => s + x.total, 0);
    yearToDate = {
      from,
      // This one counts even if the record isn't saved as paid yet.
      total: paid.some((x) => x._id.equals(p._id)) ? total : total + p.total,
    };
  }
  return {
    number: p.slip?.number ?? slipNumber(p),
    madeAt: nowIso(),
    company: { name: PAYER_NAME },
    person: {
      name: (hire as any)?.details?.legalName || user?.name || p.name,
      title:
        (member as any)?.title ||
        user?.positionTitle ||
        (hire as any)?.terms?.role ||
        null,
      email: user?.email ?? (hire as any)?.email ?? null,
      pan: bank?.pan ?? null,
      payTo: payToText(bank),
    },
    yearToDate,
  };
}

/**
 * Freezes the slip on a payment just marked paid, and emails it to the
 * person. Never throws: the payment matters more.
 */
export async function issueSlip(p: PaymentDoc) {
  try {
    const { payments } = await collections();
    const fresh = await payments.findOne({ _id: p._id });
    if (!fresh || fresh.status !== 'PAID') return;
    const slip = await slipSnapshot(fresh);
    await payments.updateOne(
      { _id: fresh._id, status: 'PAID' },
      { $set: { slip } },
    );
    const sent = await emailSlip({ ...fresh, slip });
    if (sent)
      await payments.updateOne(
        { _id: fresh._id },
        { $set: { 'slip.emailedAt': nowIso() } },
      );
  } catch (e) {
    console.error('[payments] slip', p._id.toString(), e);
  }
}

/** The PDF of a paid payment's slip, made from its frozen record. */
export async function slipPdf(p: PaymentDoc) {
  const slip = p.slip ?? (await slipSnapshot(p));
  return { bytes: await buildSlipPdf(p, slip), slip };
}

export const slipFileName = (p: PaymentDoc, slip: SlipSnapshot) =>
  `${slipTitle(p.kind)} ${slip.number} ${p.name}`
    .replace(/[^\w\s.-]+/g, '')
    .replace(/\s+/g, '-')
    .slice(0, 90) + '.pdf';

async function emailSlip(p: PaymentDoc & { slip: SlipSnapshot }) {
  const to = p.slip.person.email;
  const address = senderAddress('payroll');
  if (!to || !address || !isResendConfigured()) return false;
  const title = slipTitle(p.kind);
  const money = formatAmount(p.total, p.currency);
  const first = p.slip.person.name.split(/\s+/)[0] || 'there';
  const lines = [
    `Hi ${first},`,
    `${PAYER_NAME} has paid you ${money}${p.paid ? ` on ${longDay(p.paid.on)}` : ''}: ${p.label}.`,
    `Your ${title.toLowerCase()} is attached. You can also find it any time in the Portal under Your page > Pay.`,
  ];
  const text = lines.join('\n\n');
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const html = `<!doctype html><html><body style="margin:0;padding:24px 12px;background:#f4f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"><div style="max-width:520px;margin:0 auto;background:#fff;border-radius:12px;overflow:hidden;color:#18181b"><div style="background:#0f1f38;color:#fff;padding:18px 24px;font-size:13px;letter-spacing:.08em;text-transform:uppercase">${esc(PAYER_NAME)} · ${esc(title)}</div><div style="padding:24px;font-size:15px;line-height:1.6">${lines
    .map((l) => `<p style="margin:0 0 14px">${esc(l)}</p>`)
    .join(
      '',
    )}<p style="margin:18px 0 0;font-size:26px;font-weight:700;color:#0f1f38">${esc(money)}</p><p style="margin:2px 0 0;font-size:12px;color:#6b6b73">${esc(p.slip.number)}</p></div></div><p style="max-width:520px;margin:12px auto 0;font-size:11px;color:#8a8a93;text-align:center">Sent by ${esc(PAYER_NAME)} through the Portal.</p></body></html>`;
  const bytes = await buildSlipPdf(p, p.slip);
  const res = await sendEmail(
    {
      from: fromHeader(address, PAYER_NAME),
      to,
      subject: `${title} ${p.slip.number}: ${money} from ${PAYER_NAME}`,
      text: `${text}\n\n--\nSent by ${PAYER_NAME} through the Portal.`,
      html,
      tags: [
        { name: 'source', value: 'portal-payments' },
        { name: 'kind', value: title === 'Payslip' ? 'payslip' : 'receipt' },
      ],
      attachments: [
        {
          filename: slipFileName(p, p.slip),
          content: Buffer.from(bytes).toString('base64'),
          contentType: 'application/pdf',
          encoding: 'base64',
        },
      ],
    },
    `slip-${p._id.toString()}-${p.paid?.at ?? ''}`,
  );
  if (res.error) console.error('[payments] slip email', res.error);
  return !res.error;
}

/* ---------------------------------- words --------------------------------- */

const ONES = [
  '',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
];
const TENS = [
  '',
  '',
  'twenty',
  'thirty',
  'forty',
  'fifty',
  'sixty',
  'seventy',
  'eighty',
  'ninety',
];

const under100 = (n: number) =>
  n < 20
    ? ONES[n]
    : `${TENS[Math.floor(n / 10)]}${n % 10 ? `-${ONES[n % 10]}` : ''}`;

const under1000 = (n: number) => {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return [h ? `${ONES[h]} hundred` : '', r ? under100(r) : '']
    .filter(Boolean)
    .join(' ');
};

/** 125000 → "One lakh twenty-five thousand rupees only" (Indian numbering). */
export function rupeesInWords(amount: number) {
  let n = Math.round(Math.abs(amount));
  if (!n) return 'Zero rupees only';
  const parts: string[] = [];
  const crore = Math.floor(n / 10_000_000);
  n %= 10_000_000;
  const lakh = Math.floor(n / 100_000);
  n %= 100_000;
  const thousand = Math.floor(n / 1000);
  n %= 1000;
  if (crore) parts.push(`${under1000(crore)} crore`);
  if (lakh) parts.push(`${under100(lakh)} lakh`);
  if (thousand) parts.push(`${under100(thousand)} thousand`);
  if (n) parts.push(under1000(n));
  const words = `${parts.join(' ')} rupees only`;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/* ----------------------------------- PDF ---------------------------------- */

const A4 = { w: 595.28, h: 841.89 };
const MX = 56;
const WIDTH = A4.w - MX * 2;
const INK = rgb(0.09, 0.09, 0.1);
const MUTED = rgb(0.42, 0.42, 0.45);
const RULE = rgb(0.85, 0.85, 0.87);
const NAVY = rgb(0.059, 0.122, 0.22);
const FILL = rgb(0.957, 0.965, 0.976);
const WHITE = rgb(1, 1, 1);

const fit = (font: PDFFont, text: string, size: number, max: number) => {
  if (font.widthOfTextAtSize(text, size) <= max) return text;
  let t = text;
  while (t.length > 1 && font.widthOfTextAtSize(`${t}…`, size) > max)
    t = t.slice(0, -1);
  return `${t}…`;
};

const dayIn = (day: string) => longDay(day).replace(/^\w+, /, '');

/** "1 Dec 2026 to 31 Dec 2026" */
const periodText = (p: PaymentDoc) =>
  p.periodStart && p.periodEnd
    ? p.periodStart === p.periodEnd
      ? dayIn(p.periodStart)
      : `${dayIn(p.periodStart)} to ${dayIn(p.periodEnd)}`
    : null;

const BASE_LABEL: Record<PaymentDoc['kind'], string> = {
  SALARY: 'Pay for the period',
  TRIAL: 'Trial pay',
  CLAIM: 'Approved claim',
  ONE_OFF: 'Payment',
};

export async function buildSlipPdf(
  p: PaymentDoc,
  slip: SlipSnapshot,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const regular = await doc.embedFont(
    Buffer.from(NOTO_SANS_REGULAR, 'base64'),
    {
      subset: true,
    },
  );
  const bold = await doc.embedFont(Buffer.from(NOTO_SANS_BOLD, 'base64'), {
    subset: true,
  });
  const title = slipTitle(p.kind);
  doc.setTitle(`${title} ${slip.number}`);
  doc.setAuthor(PAYER_NAME);
  doc.setCreator('Portal');
  doc.setProducer('Portal payments');
  const made = new Date(slip.madeAt);
  if (!Number.isNaN(made.getTime())) {
    doc.setCreationDate(made);
    doc.setModificationDate(made);
  }
  const page: PDFPage = doc.addPage([A4.w, A4.h]);
  const money = (n: number) => formatAmount(n, p.currency);
  const text = (
    s: string,
    x: number,
    y: number,
    o: { size?: number; bold?: boolean; color?: typeof INK; max?: number } = {},
  ) => {
    const font = o.bold ? bold : regular;
    const size = o.size ?? 10;
    page.drawText(o.max ? fit(font, s, size, o.max) : s, {
      x,
      y,
      size,
      font,
      color: o.color ?? INK,
    });
  };
  const right = (
    s: string,
    xRight: number,
    y: number,
    o: { size?: number; bold?: boolean; color?: typeof INK } = {},
  ) => {
    const font = o.bold ? bold : regular;
    const size = o.size ?? 10;
    text(s, xRight - font.widthOfTextAtSize(s, size), y, o);
  };
  const rule = (y: number, color = RULE, thickness = 0.6) =>
    page.drawLine({
      start: { x: MX, y },
      end: { x: A4.w - MX, y },
      thickness,
      color,
    });

  // Header band.
  page.drawRectangle({
    x: 0,
    y: A4.h - 104,
    width: A4.w,
    height: 104,
    color: NAVY,
  });
  text(PAYER_NAME, MX, A4.h - 58, {
    size: 17,
    bold: true,
    color: WHITE,
    max: WIDTH * 0.62,
  });
  text(
    p.paid ? `Paid ${longDay(p.paid.on)}` : `Due ${longDay(p.dueOn)}`,
    MX,
    A4.h - 78,
    { size: 9, color: rgb(0.75, 0.8, 0.88) },
  );
  right(title.toUpperCase(), A4.w - MX, A4.h - 56, {
    size: 11,
    bold: true,
    color: WHITE,
  });
  right(slip.number, A4.w - MX, A4.h - 74, {
    size: 9,
    color: rgb(0.75, 0.8, 0.88),
  });

  // Who and what.
  let y = A4.h - 140;
  const facts: Array<[string, string]> = [
    [title === 'Payslip' ? 'Employee' : 'Paid to', slip.person.name],
  ];
  if (slip.person.title) facts.push(['Role', slip.person.title]);
  facts.push([title === 'Payslip' ? 'Pay for' : 'For', p.label]);
  const period = periodText(p);
  if (period && title === 'Payslip') facts.push(['Period', period]);
  if (p.paid)
    facts.push([
      'Paid by',
      [
        p.paid.method ? METHOD_LABEL[p.paid.method] : null,
        p.paid.reference ? `ref ${p.paid.reference}` : null,
      ]
        .filter(Boolean)
        .join(', ') || 'Recorded as paid',
    ]);
  if (slip.person.payTo) facts.push(['Paid into', slip.person.payTo]);
  if (slip.person.pan && title === 'Payslip')
    facts.push(['PAN', slip.person.pan]);
  const colW = WIDTH / 2;
  facts.forEach(([label, value], i) => {
    const x = MX + (i % 2) * colW;
    const rowY = y - Math.floor(i / 2) * 38;
    text(label.toUpperCase(), x, rowY, { size: 7, bold: true, color: MUTED });
    text(value, x, rowY - 14, { size: 10.5, max: colW - 16 });
  });
  y -= Math.ceil(facts.length / 2) * 38 + 8;
  rule(y);

  // The amounts.
  y -= 26;
  const plus = p.lines.filter((l) => l.amount > 0);
  const minus = p.lines.filter((l) => l.amount < 0);
  const section = (
    heading: string,
    rows: Array<{ label: string; note?: string | null; amount: string }>,
  ) => {
    text(heading.toUpperCase(), MX, y, { size: 7.5, bold: true, color: MUTED });
    y -= 18;
    for (const r of rows) {
      text(r.label, MX, y, { size: 10.5, max: WIDTH * 0.6 });
      right(r.amount, A4.w - MX, y, { size: 10.5 });
      if (r.note) {
        y -= 13;
        text(r.note, MX, y, { size: 8.5, color: MUTED, max: WIDTH * 0.75 });
      }
      y -= 20;
    }
    y -= 6;
  };
  section(title === 'Payslip' ? 'Earnings' : 'Amount', [
    { label: BASE_LABEL[p.kind], note: p.baseNote, amount: money(p.base) },
    ...plus.map((l) => ({
      label: LINE_LABEL[l.kind as LineKind],
      note: l.reason,
      amount: signedAmount(l.amount, p.currency),
    })),
  ]);
  if (minus.length)
    section(
      'Deductions',
      minus.map((l) => ({
        label: LINE_LABEL[l.kind as LineKind],
        note: l.reason,
        amount: signedAmount(l.amount, p.currency),
      })),
    );

  // Net pay.
  const boxH = 64;
  page.drawRectangle({
    x: MX,
    y: y - boxH + 14,
    width: WIDTH,
    height: boxH,
    color: FILL,
    borderColor: RULE,
    borderWidth: 0.6,
  });
  text(title === 'Payslip' ? 'Net pay' : 'Amount paid', MX + 16, y - 8, {
    size: 10,
    bold: true,
    color: MUTED,
  });
  text(rupeesInWords(p.total), MX + 16, y - 26, {
    size: 8.5,
    color: MUTED,
    max: WIDTH * 0.6,
  });
  right(money(p.total), A4.w - MX - 16, y - 22, {
    size: 20,
    bold: true,
    color: NAVY,
  });
  y -= boxH + 14;

  if (slip.yearToDate) {
    text(
      `Paid this financial year (from ${dayIn(slip.yearToDate.from)}), including this payslip:`,
      MX,
      y,
      { size: 9, color: MUTED },
    );
    right(money(slip.yearToDate.total), A4.w - MX, y, { size: 9, bold: true });
    y -= 16;
  }

  // Footer.
  rule(70);
  text(
    'This document was generated by the Portal and needs no signature.',
    MX,
    54,
    { size: 7.5, color: MUTED },
  );
  right(
    `${slip.number} · issued ${longDay(slip.madeAt.slice(0, 10))}`,
    A4.w - MX,
    54,
    {
      size: 7.5,
      color: MUTED,
    },
  );
  text(
    'Every payslip and receipt is kept in the Portal, under Your page > Pay.',
    MX,
    40,
    {
      size: 7,
      color: MUTED,
    },
  );

  return doc.save({ useObjectStreams: true });
}
