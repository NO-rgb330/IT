// highlight.js — IT syntax highlighting to HTML.
// Escapes everything, then colours tokens. The editor overlays this behind a
// transparent textarea, so what you type and what you see line up exactly.

import { KEYWORDS } from '../interpreter/tokens.js';

const KW = new Set(KEYWORDS);
const SLOT_RX = /^IT\d*$/i;

function escapeHtml(s) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

/**
 * Highlight one source line (no trailing newline).
 * `faultLine` underlines the whole line when the parser reported an error there.
 */
export function highlightLine(text, { faultLine = false } = {}) {
  if (!text.trim()) return faultLine ? '<span class="tok-fault"> </span>' : ' ';

  // Whole-line comment.
  const cm = /^(\s*)(#.*)$/.exec(text);
  if (cm) {
    return escapeHtml(cm[1]) + `<span class="tok-comment">${escapeHtml(cm[2])}</span>`;
  }

  // Pull out the leading indent.
  const lead = /^(\s*)/.exec(text)[1];
  let rest = text.slice(lead.length);

  let html = escapeHtml(lead);
  const first = /^([A-Za-z]+)/.exec(rest);

  if (first) {
    const word = first[1];
    const up = word.toUpperCase();
    html += KW.has(up)
      ? `<span class="tok-kw">${escapeHtml(word)}</span>`
      : escapeHtml(word);
    rest = rest.slice(word.length);
  }

  // Everything after the leading keyword is either plain text or operands.
  html += highlightTail(rest);
  return faultLine ? `<span class="tok-fault">${html}</span>` : html;
}

function highlightTail(rest) {
  let out = '';
  let i = 0;
  while (i < rest.length) {
    // Comment can only start a line, so a '#' here is just text.
    const ws = /^\s+/.exec(rest.slice(i));
    if (ws) { out += ws[0]; i += ws[0].length; continue; }

    const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest.slice(i));
    if (word) {
      const w = word[0];
      const up = w.toUpperCase();
      if (SLOT_RX.test(w)) out += `<span class="tok-slot">${escapeHtml(w)}</span>`;
      else if (KW.has(up)) out += `<span class="tok-kw">${escapeHtml(w)}</span>`;
      else out += escapeHtml(w);
      i += w.length;
      continue;
    }

    const num = /^\d+/.exec(rest.slice(i));
    if (num) { out += `<span class="tok-num">${num[0]}</span>`; i += num[0].length; continue; }

    out += escapeHtml(rest[i]);
    i++;
  }
  return out;
}

export function highlightSource(source, faults = new Set()) {
  return source
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((ln, idx) => highlightLine(ln, { faultLine: faults.has(idx + 1) }))
    .join('\n');
}

/**
 * Colour for a live IT widget, by COLOR n (§4.43).
 *
 * The IDE shell is deliberately monochrome, so COLOR n maps to a grey ramp
 * rather than real hues: n still changes the look (brighter or dimmer), it
 * just never introduces colour. Same brightness ordering as the manual's
 * rainbow, so IT7 (white) stays the default.
 */
export const COLORS = {
  1: '#8a8a8a',
  2: '#d8d8d8',
  3: '#b8b8b8',
  4: '#a0a0a0',
  5: '#c8c8c8',
  6: '#a8a8a8',
  7: '#e8e8e8',
};
