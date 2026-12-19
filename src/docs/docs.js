// docs.js — turn the embedded manual into per-keyword reference entries.
// The manual (src/docs/it-manual.js) is generated from it-lang.txt, so hover
// docs can never drift from the language definition.

import { IT_MANUAL } from './it-manual.js';

const cache = new Map();

/**
 * Split the manual into sections keyed by keyword.
 * Sections look like:
 *   4.6  RANDIT — write a random integer into a slot
 *   ==...==
 *     Signature: RANDIT SLOT COUNT TO COUNT
 *     ...prose...
 *     Related: RANDNO, SET, TO.
 */
function build() {
  if (cache.size) return cache;
  const plain = IT_MANUAL.replace(/\r\n?/g, '\n').replace(/^\\`/gm, '`').replace(/\\\$\{/g, '${');
  const lines = plain.split('\n');
  const heading = /^\s*\d+\.\d+\s+([A-Z0-9]+)[a-z]?\s*(?:[—–-]\s*(.*))?$/;

  let current = null;
  for (const raw of lines) {
    const m = heading.exec(raw);
    if (m) {
      const name = m[1].toUpperCase();
      current = { name, title: (m[2] || '').trim(), signature: '', body: [], related: [] };
      // "ITn / IT" style entries register under both spellings.
      if (!cache.has(name)) cache.set(name, current);
      continue;
    }
    if (!current) continue;
    const line = raw.trim();
    if (/^=+$/.test(line) || /^-{3,}$/.test(line)) continue;
    const sig = /^Signature:\s*(.*)$/i.exec(line);
    if (sig) { current.signature = sig[1].trim(); continue; }
    const rel = /^Related:\s*(.*)$/i.exec(line);
    if (rel) {
      current.related = rel[1].replace(/\.$/, '').split(/,|\band\b/).map((s) => s.trim()).filter(Boolean);
      continue;
    }
    if (line) current.body.push(line);
  }

  // Alias each keyword to its plural too (BTN -> BTNS), since the manual
  // refers to widgets by plural when describing their lines.
  for (const [k, v] of [...cache]) if (!cache.has(`${k}S`)) cache.set(`${k}S`, v);
  return cache;
}

/** @returns {{name:string,title:string,signature:string,body:string,related:string[]}|null} */
export function lookupKeyword(word) {
  if (!word) return null;
  const entry = build().get(word.toUpperCase());
  if (!entry) return null;
  return {
    name: entry.name,
    title: entry.title,
    signature: entry.signature,
    body: entry.body.slice(0, 14).join('\n'),
    related: entry.related,
  };
}

export function keywordCount() { return build().size; }

/** Markdown-ish body for the manual pane link-outs. */
export function sectionIndex() {
  return [...build().values()].map((e) => ({ name: e.name, title: e.title }));
}
