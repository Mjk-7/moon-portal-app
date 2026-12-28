import type { ModelFamily, TokenCounts } from './types';

/*
 * What tokens cost on the Claude API, USD per million, to say what a seat's
 * use would have cost there. From Anthropic's pricing page
 * (https://platform.claude.com/docs/en/about-claude/pricing), read on
 * 2026-12-28. Update this table when the prices change or a model comes out:
 * the first pattern that matches a model id wins, and a model that matches
 * none is priced as the newest of its family.
 *
 * An estimate: Haiku 5.5 costs more for prompts over 100,000 tokens, and
 * fast mode, batches and US-only inference have their own prices, none of
 * which Claude Code's session files say.
 */

interface Price {
  in: number;
  out: number;
  /** 5-minute cache writes. */
  cw: number;
  /** 1-hour cache writes. */
  cw1h: number;
  /** Cache reads. */
  cr: number;
}

const price = (
  input: number,
  out: number,
  cw: number,
  cw1h: number,
  cr: number,
): Price => ({ in: input, out, cw, cw1h, cr });

const PRICES: [RegExp, Price][] = [
  [/(fable|mythos)-5-2/, price(8, 40, 10, 16, 0.2)],
  [/(fable|mythos)-5-1/, price(10, 50, 12.5, 20, 0.25)],
  [/(fable|mythos)-5(?!-\d(?!\d))/, price(10, 50, 12.5, 20, 1)],
  [/opus-5-[56](?!\d)/, price(4, 20, 5, 8, 0.2)],
  [/opus-5(?!-\d(?!\d))/, price(5, 25, 6.25, 10, 0.5)],
  [/opus-4-[5-8](?!\d)/, price(5, 25, 6.25, 10, 0.5)],
  [/opus-4(-1)?(?!\d)/, price(15, 75, 18.75, 30, 1.5)],
  [/sonnet-5-[56](?!\d)/, price(2, 10, 2.5, 4, 0.1)],
  [/sonnet-5(?!-\d(?!\d))/, price(2, 10, 2.5, 4, 0.2)],
  [/sonnet-4/, price(3, 15, 3.75, 6, 0.3)],
  [/haiku-5-5/, price(0.1, 0.5, 0.125, 0.2, 0.01)],
  [/haiku-4-5/, price(1, 5, 1.25, 2, 0.1)],
];

/** A model of a family the table does not name: the family's newest price. */
const FAMILY_PRICE: Record<Exclude<ModelFamily, 'other'>, Price> = {
  fable: price(8, 40, 10, 16, 0.2),
  opus: price(4, 20, 5, 8, 0.2),
  sonnet: price(2, 10, 2.5, 4, 0.1),
  haiku: price(0.1, 0.5, 0.125, 0.2, 0.01),
};

export function modelFamily(model: string): ModelFamily {
  const id = model.toLowerCase();
  if (/fable|mythos/.test(id)) return 'fable';
  if (id.includes('opus')) return 'opus';
  if (id.includes('sonnet')) return 'sonnet';
  if (id.includes('haiku')) return 'haiku';
  return 'other';
}

const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** "claude-opus-5-6" as "Opus 5.6"; ids it cannot read are shown as they are. */
export function modelLabel(model: string): string {
  const id = model.toLowerCase();
  // claude-opus-4-8, claude-sonnet-4-5-20250929, us.anthropic.claude-haiku-5-5
  const now = id.match(
    /(fable|mythos|opus|sonnet|haiku)-(\d{1,2})(?:-(\d{1,2}))?(?!\d)/,
  );
  if (now) return `${cap(now[1])} ${now[2]}${now[3] ? `.${now[3]}` : ''}`;
  // claude-3-5-sonnet-20241022
  const old = id.match(/(\d{1,2})(?:-(\d{1,2}))?-(opus|sonnet|haiku)/);
  if (old) return `${cap(old[3])} ${old[1]}${old[2] ? `.${old[2]}` : ''}`;
  return model;
}

function priceOf(model: string): Price | null {
  const id = model.toLowerCase();
  const found = PRICES.find(([pattern]) => pattern.test(id));
  if (found) return found[1];
  const family = modelFamily(id);
  return family === 'other' ? null : FAMILY_PRICE[family];
}

/** USD for these tokens on the API; 0 for a model with no known price. */
export function worthOf(model: string, tokens: TokenCounts): number {
  const p = priceOf(model);
  if (!p) return 0;
  return (
    (tokens.in * p.in +
      tokens.out * p.out +
      tokens.cw * p.cw +
      tokens.cw1h * p.cw1h +
      tokens.cr * p.cr) /
    1_000_000
  );
}
