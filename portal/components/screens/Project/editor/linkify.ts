import type { Node as PMNode } from '@tiptap/pm/model';
import {
  type EditorState,
  Plugin,
  PluginKey,
  type Transaction,
} from '@tiptap/pm/state';
import {
  combineTransactionSteps,
  Extension,
  getChangedRanges,
} from '@tiptap/react';

import { findUrls } from '@/lib/workspace/linkify';

/*
 * Web addresses written as plain text become links. Tiptap's own autolink
 * only catches an address as it is typed, followed by a space; this also
 * links the ones that arrive another way: text pasted with addresses inside
 * it, and pages saved before (or written by an assistant) with bare
 * addresses in them, which get linked as the page opens.
 *
 * A click on a link opens it in a new tab, while writing too. Select the
 * link's text to change it.
 */

/** Adds link marks to bare addresses in the text blocks between from and to. */
const linkRange = (
  state: EditorState,
  tr: Transaction,
  from: number,
  to: number,
) => {
  const { link, code } = state.schema.marks;
  if (!link) return;
  state.doc.nodesBetween(from, to, (node: PMNode, pos: number) => {
    if (!node.isTextblock) return true;
    if (node.type.spec.code) return false;
    // One character per inline leaf (line breaks, images) keeps offsets true.
    const text = node.textBetween(0, node.content.size, undefined, ' ');
    for (const url of findUrls(text)) {
      const start = pos + 1 + url.start;
      const end = pos + 1 + url.end;
      if (state.doc.rangeHasMark(start, end, link)) continue;
      if (code && state.doc.rangeHasMark(start, end, code)) continue;
      tr.addMark(start, end, link.create({ href: url.href }));
    }
    return false;
  });
};

/** The transaction that links every bare address in the document, if any. */
export const linkifyDoc = (state: EditorState): Transaction | null => {
  const tr = state.tr;
  linkRange(state, tr, 0, state.doc.content.size);
  if (!tr.docChanged) return null;
  return tr.setMeta('addToHistory', false).setMeta('preventAutolink', true);
};

export const LinkifyText = Extension.create({
  name: 'linkifyText',

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('linkifyText'),
        appendTransaction: (transactions, oldState, newState) => {
          const pasted = transactions.some(
            (t) =>
              t.docChanged &&
              ['paste', 'drop'].includes(t.getMeta('uiEvent') as string),
          );
          if (!pasted) return null;
          const tr = newState.tr;
          const changes = getChangedRanges(
            combineTransactionSteps(oldState.doc, [...transactions]),
          );
          for (const { newRange } of changes)
            linkRange(newState, tr, newRange.from, newRange.to);
          return tr.docChanged ? tr : null;
        },
        props: {
          // Reading, the link is a plain <a target="_blank"> and opens
          // itself. Writing, the editor would only move the cursor there.
          handleClick: (view, _pos, event) => {
            if (!view.editable || event.button !== 0) return false;
            if (!view.state.selection.empty) return false;
            const a = (event.target as HTMLElement | null)?.closest?.('a');
            if (!a || !view.dom.contains(a)) return false;
            const href = a.getAttribute('href');
            if (!href || !/^(https?:|mailto:)/i.test(href)) return false;
            window.open(href, '_blank', 'noopener,noreferrer');
            event.preventDefault();
            return true;
          },
        },
      }),
    ];
  },
});
