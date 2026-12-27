/*
 * Web addresses written as plain text in a page ("see https://example.com",
 * "www.figma.com/file/…"). The page editor and the Markdown reader turn them
 * into links, so they open with a click. Same rule as links in chat: a link
 * runs to the next space, minus a trailing full stop, comma, bracket or quote.
 */

/** A web address in text: `https://…`, `http://…` or `www.…`. */
export const URL_IN_TEXT =
  /\b(?:https?:\/\/|www\.)[^\s<>]*[^\s<>.,:;"'`\]}!?*_~]/gi;

/** Where a link can go: a web address gets `https://` when it has none. */
export const hrefFor = (url: string) =>
  /^www\./i.test(url) ? `https://${url}` : url;

export type FoundUrl = {
  start: number;
  end: number;
  text: string;
  href: string;
};

/** Every web address in some text, in order. */
export const findUrls = (text: string): FoundUrl[] => {
  if (!/https?:\/\/|www\./i.test(text)) return [];
  return Array.from(text.matchAll(URL_IN_TEXT), (m) => {
    let url = m[0];
    // "(see https://x.com/a)" keeps its closing bracket out of the link,
    // but "https://en.wikipedia.org/wiki/Moon_(disambiguation)" keeps its own.
    while (url.endsWith(')') && count(url, '(') < count(url, ')'))
      url = url.slice(0, -1);
    const start = m.index ?? 0;
    return { start, end: start + url.length, text: url, href: hrefFor(url) };
  }).filter((u) => u.text.length > 'www.'.length);
};

const count = (text: string, ch: string) => text.split(ch).length - 1;
