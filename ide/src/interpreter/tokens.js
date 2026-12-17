// tokens.js — keyword table and line classification helpers for the IT language.
// IT v1.4: 45 keywords. See it-lang.txt for the full reference.

export const KEYWORDS = Object.freeze([
  // Core (33)
  'IT', 'SET', 'M', 'LITERAL', 'TO', 'RANDIT', 'RANDNO',
  'ADD', 'SUB', 'MULTI', 'DIV',
  'SAY', 'ASK', 'BEEP', 'WAIT',
  'IF', 'ELIF', 'ELSE', 'IS', 'LESS', 'MORE', 'NOT',
  'LOOP', 'STOP',
  'WIN', 'POS', 'SIZE', 'CLOSE', 'ROW',
  'TEXT', 'BAR', 'BOX', 'BTN',
  // Expansion Pack 1 (11)
  'MOD', 'CLEAR', 'ASKKEY', 'NEXT', 'MARK', 'RUN', 'RETURN',
  'AT', 'HIDE', 'SHOW', 'COLOR',
  // v1.4 (1)
  'THAN',
]);

export const KEYWORD_SET = new Set(KEYWORDS);

// Keywords that cannot start a line on their own (they are part of a line).
export const NON_STATEMENT = new Set(['M', 'TO', 'IS', 'LESS', 'MORE', 'NOT', 'THAN', 'LITERAL', 'AT']);

// Math commands: these participate in chain semantics (§2).
export const CHAIN_OPS = new Set(['ADD', 'SUB', 'MULTI', 'DIV']);

// Commands that take a free-text tail that must never be re-parsed as syntax.
export const TEXT_TAIL_CMDS = new Set(['SAY', 'TEXT', 'ASK', 'WIN', 'BTN', 'MARK', 'RUN']);

// Widget/layout commands that require an active window.
export const WIDGET_CMDS = new Set(['ROW', 'TEXT', 'BAR', 'BOX', 'BTN', 'COLOR', 'POS', 'SIZE']);

// Commands that describe the shape of the program (used for run-mode detection).
export const COMMAND_SET = new Set([
  ...KEYWORDS.filter((k) => !NON_STATEMENT.has(k)),
]);

/**
 * Split a source line into leading whitespace and the trimmed remainder.
 * Tabs are significant: they are a syntax error anywhere in indentation.
 */
export function splitIndent(rawLine) {
  const m = /^([ \t]*)(.*)$/.exec(rawLine);
  return { indentRaw: m[1], body: m[2] };
}

/**
 * Indentation width in "levels". Four spaces per level (§ GLOBAL RULES).
 * Returns { level, bad } where bad explains a syntax problem, if any.
 */
export function indentLevel(indentRaw) {
  if (indentRaw.includes('\t')) {
    return { level: 0, bad: 'TAB IN INDENTATION' };
  }
  if (indentRaw.length % 4 !== 0) {
    return { level: Math.floor(indentRaw.length / 4), bad: 'BAD INDENTATION' };
  }
  return { level: indentRaw.length / 4, bad: null };
}

/** True for an empty line or a line of only spaces (GLOBAL RULES: blank). */
export function isBlank(rawLine) {
  return /^[ \t]*$/.test(rawLine);
}

/** True for a whole-line comment: # as the first non-space character. */
export function isComment(rawLine) {
  return /^[ \t]*#/.test(rawLine);
}

/** First word of a body, uppercased. Empty string for a body with no words. */
export function firstWord(body) {
  const m = /^([A-Za-z]+)/.exec(body.trimStart());
  return m ? m[1].toUpperCase() : '';
}

/** Split text on whitespace. IT syntax is flat: no quoting inside operands. */
export function tokenizeSafe(text) {
  const toks = [];
  let i = 0;
  while (i < text.length) {
    if (/\s/.test(text[i])) { i++; continue; }
    let j = i;
    while (j < text.length && !/\s/.test(text[j])) j++;
    toks.push(text.slice(i, j));
    i = j;
  }
  return toks;
}

/** True when text contains a hyphen (legal in TEXT, banned in printed numbers). */
export function hasHyphen(s) {
  return s.includes('-');
}
