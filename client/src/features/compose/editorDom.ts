/**
 * DOM helpers for the composer's contentEditable root.
 *
 * Structure inside the root (all top-level):
 *   …body nodes (what the user writes)…
 *   <div data-aura-signature="id">…</div>   (optional)
 *   <div data-aura-quote="reply|forward">…</div>   (optional)
 */
import type { Signature, WritingSuggestion } from '@shared/types';
import { CID_ATTR, QUOTE_SELECTOR, REMOTE_SRC_ATTR, SIG_ATTR, SIG_SELECTOR, escapeHtml, sanitizeHtml } from './composeUtils';

const BLOCK_TAGS = new Set([
  'DIV', 'P', 'LI', 'UL', 'OL', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TABLE', 'TR', 'PRE', 'SECTION', 'ARTICLE', 'HR',
]);

function isMarker(node: Node): boolean {
  if (!(node instanceof Element)) return false;
  return node.matches(`${SIG_SELECTOR},${QUOTE_SELECTOR}`) || !!node.querySelector(`${SIG_SELECTOR},${QUOTE_SELECTOR}`);
}

/** First top-level node that is (or contains) the signature or quote. */
export function bodyBoundary(root: HTMLElement): ChildNode | null {
  for (const n of Array.from(root.childNodes)) if (isMarker(n)) return n;
  return null;
}

export function bodyNodes(root: HTMLElement): ChildNode[] {
  const out: ChildNode[] = [];
  for (const n of Array.from(root.childNodes)) {
    if (isMarker(n)) break;
    out.push(n);
  }
  return out;
}

export function isInBody(root: HTMLElement, node: Node | null): boolean {
  if (!node || !root.contains(node)) return false;
  let top: Node | null = node;
  while (top && top.parentNode !== root) top = top.parentNode;
  if (!top) return node === root;
  const boundary = bodyBoundary(root);
  if (!boundary) return true;
  if (top === boundary) return false;
  return !!(top.compareDocumentPosition(boundary) & Node.DOCUMENT_POSITION_FOLLOWING);
}

export interface TextSegment {
  node: Text;
  start: number;
  end: number;
}

/** Plain text of the body (signature & quote excluded) plus a map back to text nodes. */
export function extractBodyText(root: HTMLElement): { text: string; segments: TextSegment[] } {
  let text = '';
  const segments: TextSegment[] = [];
  const newline = () => {
    if (text && !text.endsWith('\n')) text += '\n';
  };
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const value = (node as Text).data;
      if (!value) return;
      segments.push({ node: node as Text, start: text.length, end: text.length + value.length });
      text += value;
      return;
    }
    if (!(node instanceof Element)) return;
    if (node.tagName === 'BR') {
      text += '\n';
      return;
    }
    if (node.tagName === 'STYLE' || node.tagName === 'SCRIPT') return;
    const block = BLOCK_TAGS.has(node.tagName);
    if (block) newline();
    node.childNodes.forEach(walk);
    if (block) newline();
  };
  bodyNodes(root).forEach(walk);
  return { text: text.replace(/ /g, ' '), segments };
}

export function getBodyText(root: HTMLElement): string {
  return extractBodyText(root).text.replace(/\n{3,}/g, '\n\n').trim();
}

export function isBodyEmpty(root: HTMLElement): boolean {
  const nodes = bodyNodes(root);
  if (nodes.some((n) => n instanceof Element && (n.matches('img,table,hr') || n.querySelector('img,table,hr')))) return false;
  return !extractBodyText(root).text.trim();
}

export function getBodyHtml(root: HTMLElement): string {
  return bodyNodes(root)
    .map((n) => (n instanceof Element ? n.outerHTML : n.nodeType === Node.TEXT_NODE ? escapeHtml(n.textContent ?? '') : ''))
    .join('');
}

function fragmentFromHtml(html: string): DocumentFragment {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  return tpl.content;
}

/** Replace everything above the signature/quote. Returns the last inserted node (for caret placement). */
export function setBodyHtml(root: HTMLElement, html: string): Node | null {
  bodyNodes(root).forEach((n) => n.remove());
  const boundary = bodyBoundary(root);
  const frag = fragmentFromHtml(html || '<div><br></div>');
  const last = frag.lastChild;
  if (boundary) {
    frag.appendChild(fragmentFromHtml('<div><br></div>'));
    root.insertBefore(frag, boundary);
  } else root.appendChild(frag);
  return last;
}

export function appendToBody(root: HTMLElement, html: string): Node | null {
  const nodes = bodyNodes(root);
  // Drop trailing empty spacer lines so the continuation follows the text directly.
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i];
    const empty = n instanceof Element ? !n.textContent?.trim() && !n.querySelector('img,table') : !n.textContent?.trim();
    if (!empty) break;
    n.remove();
  }
  const boundary = bodyBoundary(root);
  const frag = fragmentFromHtml(html);
  const last = frag.lastChild;
  if (boundary) {
    frag.appendChild(fragmentFromHtml('<div><br></div>'));
    root.insertBefore(frag, boundary);
  } else root.appendChild(frag);
  return last;
}

export function getSignatureId(root: HTMLElement): string | null {
  const el = findSignature(root);
  return el ? el.getAttribute(SIG_ATTR) : null;
}

function findSignature(root: HTMLElement): HTMLElement | null {
  for (const el of Array.from(root.querySelectorAll<HTMLElement>(SIG_SELECTOR))) if (!el.closest(QUOTE_SELECTOR)) return el;
  return null;
}

export function setSignature(root: HTMLElement, sig: Signature | null) {
  const existing = findSignature(root);
  if (!sig) {
    if (existing) {
      const prev = existing.previousSibling;
      existing.remove();
      // remove the spacer we added before it, if it is empty
      if (prev instanceof HTMLElement && prev.tagName === 'DIV' && prev.innerHTML === '<br>' && prev.previousSibling) prev.remove();
    }
    return;
  }
  const inner = sanitizeHtml(sig.html);
  if (existing) {
    existing.setAttribute(SIG_ATTR, sig.id);
    existing.innerHTML = inner;
    return;
  }
  const wrapper = document.createElement('div');
  wrapper.setAttribute(SIG_ATTR, sig.id);
  wrapper.innerHTML = inner;
  const quote = Array.from(root.childNodes).find((n) => n instanceof Element && (n.matches(QUOTE_SELECTOR) || n.querySelector(QUOTE_SELECTOR)));
  const spacer = () => fragmentFromHtml('<div><br></div>');
  if (quote) {
    root.insertBefore(wrapper, quote);
    root.insertBefore(spacer(), quote);
  } else {
    const last = root.lastChild;
    const lastEmpty = last instanceof HTMLElement && last.innerHTML === '<br>';
    if (!lastEmpty) root.appendChild(spacer());
    root.appendChild(wrapper);
  }
}

/** Clone for sending: restore hidden remote images and cid: references. */
export function serializeEditorHtml(root: HTMLElement): string {
  const clone = root.cloneNode(true) as HTMLElement;
  clone.querySelectorAll(`[${REMOTE_SRC_ATTR}]`).forEach((img) => {
    img.setAttribute('src', img.getAttribute(REMOTE_SRC_ATTR) ?? '');
    img.removeAttribute(REMOTE_SRC_ATTR);
  });
  clone.querySelectorAll(`[${CID_ATTR}]`).forEach((img) => {
    img.setAttribute('src', `cid:${img.getAttribute(CID_ATTR)}`);
    img.removeAttribute(CID_ATTR);
  });
  clone.querySelectorAll('[contenteditable]').forEach((el) => el.removeAttribute('contenteditable'));
  return clone.innerHTML;
}

export function hasHiddenImages(root: HTMLElement): boolean {
  return !!root.querySelector(`[${REMOTE_SRC_ATTR}]`);
}

export function revealHiddenImages(root: HTMLElement) {
  root.querySelectorAll(`[${REMOTE_SRC_ATTR}]`).forEach((img) => {
    img.setAttribute('src', img.getAttribute(REMOTE_SRC_ATTR) ?? '');
    img.removeAttribute(REMOTE_SRC_ATTR);
  });
}

/* ───────── Caret & ranges ───────── */

export function placeCaret(node: Node, atEnd = true) {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  if (node.nodeType === Node.TEXT_NODE) {
    range.setStart(node, atEnd ? (node as Text).length : 0);
    range.collapse(true);
  } else {
    range.selectNodeContents(node);
    range.collapse(!atEnd);
  }
  sel.removeAllRanges();
  sel.addRange(range);
}

export function caretAtBodyStart(root: HTMLElement) {
  const first = bodyNodes(root)[0];
  if (first) placeCaret(first, false);
  else placeCaret(root, false);
}

export function caretAtBodyEnd(root: HTMLElement) {
  const nodes = bodyNodes(root);
  // Prefer the last non-empty body line; otherwise the first line.
  for (let i = nodes.length - 1; i >= 0; i--) {
    if (nodes[i].textContent?.trim()) return placeCaret(nodes[i], true);
  }
  if (nodes[0]) placeCaret(nodes[0], false);
  else placeCaret(root, true);
}

function rangeFromOffsets(segments: TextSegment[], start: number, end: number): Range | null {
  const startSeg = segments.find((s) => start >= s.start && start < s.end) ?? segments.find((s) => start === s.end);
  const endSeg = segments.find((s) => end > s.start && end <= s.end) ?? segments.find((s) => end === s.start);
  if (!startSeg || !endSeg) return null;
  const range = document.createRange();
  range.setStart(startSeg.node, start - startSeg.start);
  range.setEnd(endSeg.node, end - endSeg.start);
  return range;
}

/** Apply a writing suggestion by offsets (verified against the text) or, failing that, by nearest text match. */
export function applySuggestionToDom(root: HTMLElement, s: WritingSuggestion): boolean {
  const { text, segments } = extractBodyText(root);
  let start = -1;
  if (text.slice(s.start, s.end) === s.original) start = s.start;
  else if (s.original) {
    let best = -1;
    let idx = text.indexOf(s.original);
    while (idx !== -1) {
      if (best === -1 || Math.abs(idx - s.start) < Math.abs(best - s.start)) best = idx;
      idx = text.indexOf(s.original, idx + 1);
    }
    start = best;
  }
  if (start < 0) return false;
  const range = rangeFromOffsets(segments, start, start + s.original.length);
  if (!range) return false;
  range.deleteContents();
  if (s.replacement) range.insertNode(document.createTextNode(s.replacement));
  range.startContainer.parentNode?.normalize?.();
  return true;
}

/** Replace a range with plain text (multi-line text becomes <br>-separated). Returns the last inserted node. */
export function replaceRangeWithText(range: Range, text: string): Node | null {
  range.deleteContents();
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const frag = document.createDocumentFragment();
  lines.forEach((line, i) => {
    if (i > 0) frag.appendChild(document.createElement('br'));
    if (line) frag.appendChild(document.createTextNode(line));
  });
  const last = frag.lastChild;
  range.insertNode(frag);
  return last;
}

export function closestLink(node: Node | null, root: HTMLElement): HTMLAnchorElement | null {
  let n: Node | null = node;
  while (n && n !== root) {
    if (n instanceof HTMLAnchorElement) return n;
    n = n.parentNode;
  }
  return null;
}
