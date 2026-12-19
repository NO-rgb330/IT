// parser.js — turn IT source into an AST of blocks and commands.
// Grammar follows it-lang.txt: one command per line, 4-space indent, blank
// and comment lines ignored and never affecting indentation.

import {
  CHAIN_OPS, NON_STATEMENT, firstWord, indentLevel, isBlank, isComment,
  tokenizeSafe as safeTokenize,
} from './tokens.js';

export class SyntaxError_ extends Error {
  constructor(message, line, code = 2) {
    super(message);
    this.name = 'ITSyntaxError';
    this.line = line;
    this.code = code;
  }
}

const isSlotToken = (t) => /^IT(\d+)?$/.test(t);
const isDigitToken = (t) => /^\d+$/.test(t);
const isNumStart = (t) => t === 'M' || isDigitToken(t);

// When non-null, parse() recovers from syntax errors and appends them here
// instead of aborting on the first one. Set only for the duration of parseAll().
let collecting = null;

/**
 * Parse a whole program.
 * @returns {{type:'Program', body: Node[]}}
 */
export function parse(source) {
  const { program, errors } = parseAll(source);
  if (errors.length) throw new SyntaxError_(errors[0].message, errors[0].line);
  return program;
}

/**
 * Parse and collect *every* syntax error instead of stopping at the first.
 * Recovery is line-based: a bad statement is dropped along with any block
 * indented under it, then parsing continues at the next line of the same or
 * shallower level. That keeps later errors reportable without inventing an
 * AST for broken code.
 *
 * @returns {{program: object|null, errors: {line:number, message:string}[]}}
 */
export function parseAll(source) {
  const rawLines = source.replace(/\r\n?/g, '\n').split('\n');
  const lines = [];
  const errors = [];

  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i];
    if (isBlank(raw) || isComment(raw)) continue;
    const m = /^([ \t]*)(.*)$/.exec(raw);
    const indentRaw = m ? m[1] : '';
    const body = m ? m[2] : '';
    const { level, bad } = indentLevel(indentRaw);
    if (bad) { errors.push({ line: i + 1, message: bad }); continue; }
    lines.push({ no: i + 1, level, body: body.replace(/\s+$/, ''), raw });
  }

  collecting = errors;
  let program = null;
  try {
    const pos = { i: 0 };
    const body = parseBlock(lines, pos, 0);
    // Anything left over is a line indented deeper than the program root.
    if (pos.i < lines.length) errors.push({ line: lines[pos.i].no, message: 'UNEXPECTED INDENT' });
    program = { type: 'Program', body };
    if (!errors.length) linkChainMarkers(program);
  } finally {
    collecting = null;
  }

  errors.sort((a, b) => a.line - b.line);
  return { program: errors.length ? null : program, errors };
}

function parseBlock(lines, pos, level) {
  const nodes = [];
  while (pos.i < lines.length) {
    const line = lines[pos.i];
    if (line.level < level) break;
    if (line.level > level) {
      if (!collecting) throw new SyntaxError_('UNEXPECTED INDENT', line.no);
      collecting.push({ line: line.no, message: 'UNEXPECTED INDENT' });
      // Skip the over-indented line and everything nested under it.
      pos.i++;
      while (pos.i < lines.length && lines[pos.i].level > level) pos.i++;
      continue;
    }
    try {
      nodes.push(parseStatement(lines, pos, level));
    } catch (err) {
      if (!collecting || !(err instanceof SyntaxError_)) throw err;
      collecting.push({ line: err.line, message: err.message });
      // Drop the bad statement and any block indented beneath it, so the next
      // error in the file is still reachable.
      pos.i++;
      while (pos.i < lines.length && lines[pos.i].level > line.level) pos.i++;
    }
  }
  return nodes;
}

function parseStatement(lines, pos, level) {
  const line = lines[pos.i];
  const word = firstWord(line.body);

  if (word === 'IF') return parseIfGroup(lines, pos, level);
  if (word === 'ROW') return parseRow(lines, pos, level);
  if (word === 'BTN') return parseBtn(lines, pos, level);
  if (word === 'LOOP') return parseLoop(lines, pos, level);
  if (word === 'ELIF' || word === 'ELSE') {
    throw new SyntaxError_(`${word} WITHOUT IF`, line.no);
  }
  if (pos.i + 1 < lines.length && lines[pos.i + 1].level > level) {
    if (!['LOOP', 'IF', 'ROW', 'BTN'].includes(word)) {
      throw new SyntaxError_(`UNEXPECTED INDENT AFTER ${word || 'LINE'}`, lines[pos.i + 1].no);
    }
  }
  pos.i++;
  return parseSimple(line, level);
}

function parseIfGroup(lines, pos, level) {
  const IF = parseSimple(lines[pos.i], level);
  pos.i++;
  IF.then = parseBlock(lines, pos, level + 1);
  IF.branches = [{ kind: 'if', cond: IF.cond, body: IF.then }];
  IF.else = null;

  while (pos.i < lines.length && lines[pos.i].level === level) {
    const w = firstWord(lines[pos.i].body);
    if (w === 'ELIF') {
      const node = parseSimple(lines[pos.i], level);
      pos.i++;
      node.branches = [];
      const body = parseBlock(lines, pos, level + 1);
      IF.branches.push({ kind: 'elif', cond: node.cond, body });
    } else if (w === 'ELSE') {
      const node = parseSimple(lines[pos.i], level);
      pos.i++;
      IF.else = parseBlock(lines, pos, level + 1);
    } else {
      break;
    }
  }
  return IF;
}

function parseLoop(lines, pos, level) {
  const node = parseSimple(lines[pos.i], level);
  pos.i++;
  node.body = parseBlock(lines, pos, level + 1);
  return node;
}

function parseRow(lines, pos, level) {
  const line = lines[pos.i];
  if (line.body.trim().toUpperCase() !== 'ROW') {
    throw new SyntaxError_('ROW TAKES NO ARGUMENTS', line.no);
  }
  pos.i++;
  const children = parseBlock(lines, pos, level + 1);
  return { type: 'Row', line: line.no, children };
}

function parseBtn(lines, pos, level) {
  const line = lines[pos.i];
  const rest = line.body.trim().slice(3).trim();
  if (!rest) throw new SyntaxError_('BTN NEEDS A LABEL', line.no);
  pos.i++;
  const handler = parseBlock(lines, pos, level + 1);
  return { type: 'Btn', line: line.no, label: rest, body: handler, level };
}

// ---------------------------------------------------------------------------
// Simple (non-block) statements
// ---------------------------------------------------------------------------

function parseSimple(line, level) {
  const w = firstWord(line.body);
  const no = line.no;

  if (!w) throw new SyntaxError_('EMPTY COMMAND', no);
  if (NON_STATEMENT.has(w) && !(w === 'AT')) {
    throw new SyntaxError_(`${w} CANNOT START A LINE`, no);
  }

  const rest = line.body.trim().slice(w.length).replace(/^\s+/, '');

  switch (w) {
    case 'SET': return parseSet(no, rest);
    case 'RANDIT': return parseRandit(no, rest);
    case 'ADD': case 'SUB': case 'MULTI': case 'DIV': case 'MOD':
      return parseMath(no, w, rest);
    case 'SAY': return parseSay(no, rest);
    case 'ASK': return parseAsk(no, rest);
    case 'ASKKEY': return parseSlotOnly(no, 'AskKey', rest);
    case 'BEEP': return noArgs(no, 'Beep', rest);
    case 'CLEAR': return noArgs(no, 'Clear', rest);
    case 'WAIT': return { type: 'Wait', line: no, value: parseCount(no, rest) };
    case 'MOD': return parseMath(no, 'MOD', rest);
    case 'LOOP': {
      const value = parseCount(no, rest);
      return { type: 'Loop', line: no, count: value };
    }
    case 'STOP': return noArgs(no, 'Stop', rest);
    case 'NEXT': return noArgs(no, 'Next', rest);
    case 'RETURN': return noArgs(no, 'Return', rest);
    case 'MARK': {
      if (!rest.trim()) throw new SyntaxError_('MARK NEEDS A NAME', no);
      return { type: 'Mark', line: no, name: rest.trim() };
    }
    case 'RUN': {
      if (!rest.trim()) throw new SyntaxError_('RUN NEEDS A NAME', no);
      return { type: 'Run', line: no, name: rest.trim() };
    }
    case 'WIN': return parseWin(no, rest);
    case 'POS': return parsePos(no, rest);
    case 'SIZE': return parseSize(no, rest);
    case 'CLOSE': return parseClose(no, rest);
    case 'HIDE': return parseHideShow(no, 'Hide', rest);
    case 'SHOW': return parseHideShow(no, 'Show', rest);
    case 'COLOR': return { type: 'Color', line: no, value: parseVal(no, rest) };
    case 'TEXT': return { type: 'Text', line: no, ...parseTextArg(rest) };
    case 'BAR': return parseBar(no, rest);
    case 'BOX': return parseSlotOnly(no, 'Box', rest);
    case 'IF': return { type: 'If', line: no, cond: parseCond(no, rest) };
    case 'ELIF': return { type: 'Elif', line: no, cond: parseCond(no, rest) };
    case 'ELSE': return { type: 'Else', line: no };
    default:
      throw new SyntaxError_(`UNKNOWN KEYWORD ${w}`, no);
  }
}

function noArgs(no, type, rest) {
  if (rest.trim()) throw new SyntaxError_(`${type.toUpperCase()} TAKES NO ARGUMENTS`, no);
  return { type, line: no };
}

// --- SET / RANDIT ----------------------------------------------------------

function parseSet(no, rest) {
  const toks = tokenize(no, rest);
  if (toks.length < 2) throw new SyntaxError_('SET NEEDS A SLOT AND A VALUE', no);
  const slot = parseSlotToken(no, toks[0]);
  const value = parseValTokens(no, toks.slice(1));
  return { type: 'Set', line: no, slot, value };
}

function parseRandit(no, rest) {
  const toks = tokenize(no, rest);
  if (toks.length < 4) throw new SyntaxError_('RANDIT NEEDS SLOT COUNT TO COUNT', no);
  const slot = parseSlotToken(no, toks[0]);

  let i = 1;
  const min = parseCountTokens(no, toks.slice(i));
  i += min.used;
  if (toks[i] !== 'TO') throw new SyntaxError_('RANDIT NEEDS TO', no);
  i++;
  const max = parseCountTokens(no, toks.slice(i));
  i += max.used;

  if (i !== toks.length) throw new SyntaxError_('TRAILING TEXT IN RANDIT', no);
  return { type: 'Randit', line: no, slot, min, max };
}

function parseMath(no, op, rest) {
  const toks = tokenize(no, rest);
  if (toks.length < 2) throw new SyntaxError_(`${op} NEEDS A SLOT AND A VALUE`, no);
  const slot = parseSlotToken(no, toks[0]);
  const value = parseValTokens(no, toks.slice(1));
  return { type: 'Math', line: no, op, slot, value };
}

// --- SAY / ASK / TEXT ------------------------------------------------------

function parseSay(no, rest) {
  const arg = parseTextArg(rest);
  return { type: 'Say', line: no, ...arg };
}

function parseTextArg(rest) {
  const trimmed = rest.replace(/^\s+/, '');
  if (!trimmed) return { verbatim: '', isText: true, literal: false };

  // LITERAL is consumed only when it is the first token after SAY/TEXT.
  const m = /^LITERAL(?=\s|$)(.*)$/.exec(trimmed);
  let literal = false;
  let text = trimmed;
  if (m) {
    literal = true;
    text = m[1].replace(/^\s+/, '');
  }

  if (!literal) {
    // A bare single VAL token dereferences (§4.12).
    const toks = safeTokenize(text);
    if (toks && isValTokens(toks)) {
      return { verbatim: text, isText: false, literal: false };
    }
  }
  return { verbatim: text, isText: true, literal };
}

function parseAsk(no, rest) {
  const toks = tokenizeSplitFirst(no, rest);
  if (!toks) throw new SyntaxError_('ASK NEEDS A SLOT', no);
  const { first, restText } = toks;
  const slot = parseSlotToken(no, first);
  return { type: 'Ask', line: no, slot, prompt: restText.trim() };
}

// --- Window commands -------------------------------------------------------

function parseWin(no, rest) {
  const { first, restText } = tokenizeSplitFirst(no, rest) || {};
  if (!first) throw new SyntaxError_('WIN NEEDS A SLOT AND A TITLE', no);
  const slot = parseSlotToken(no, first);
  if (!restText.trim()) throw new SyntaxError_('WIN NEEDS A TITLE', no);
  return { type: 'Win', line: no, slot, title: restText.trim() };
}

function parsePos(no, rest) {
  const toks = tokenize(no, rest);
  if (toks.length < 2) throw new SyntaxError_('POS NEEDS X AND Y', no);
  const x = parseCountTokens(no, toks);
  const usedX = countConsumed(toks);
  const y = parseCountTokens(no, toks.slice(usedX));
  const usedY = countConsumed(toks.slice(usedX));
  if (toks.length !== usedX + usedY) throw new SyntaxError_('POS TAKES TWO VALUES', no);
  return { type: 'Pos', line: no, x, y };
}

function parseSize(no, rest) {
  const toks = tokenize(no, rest);
  if (toks.length < 2) throw new SyntaxError_('SIZE NEEDS WIDTH AND HEIGHT', no);
  const w = parseCountTokens(no, toks);
  const usedW = countConsumed(toks);
  const h = parseCountTokens(no, toks.slice(usedW));
  const usedH = countConsumed(toks.slice(usedW));
  if (toks.length !== usedW + usedH) throw new SyntaxError_('SIZE TAKES TWO VALUES', no);
  return { type: 'Size', line: no, w, h };
}

function parseClose(no, rest) {
  const trimmed = rest.trim();
  if (!trimmed) return { type: 'Close', line: no, slot: null };
  const toks = tokenize(no, trimmed);
  if (toks.length !== 1) throw new SyntaxError_('CLOSE TAKES ONE SLOT', no);
  return { type: 'Close', line: no, slot: parseSlotToken(no, toks[0]) };
}

function parseHideShow(no, type, rest) {
  const toks = tokenize(no, rest);
  if (toks.length !== 1) throw new SyntaxError_(`${type.toUpperCase()} TAKES ONE SLOT`, no);
  return { type, line: no, slot: parseSlotToken(no, toks[0]) };
}

function parseBar(no, rest) {
  const toks = tokenize(no, rest);
  if (toks.length < 2) throw new SyntaxError_('BAR NEEDS A SLOT AND A MAX', no);
  const slot = parseSlotToken(no, toks[0]);
  const max = parseCountTokens(no, toks.slice(1));
  if (countConsumed(toks.slice(1)) !== toks.length - 1) {
    throw new SyntaxError_('TRAILING TEXT IN BAR', no);
  }
  return { type: 'Bar', line: no, slot, max };
}

function parseSlotOnly(no, type, rest) {
  const toks = tokenize(no, rest);
  if (toks.length !== 1) throw new SyntaxError_(`${type.toUpperCase()} TAKES ONE SLOT`, no);
  return { type, line: no, slot: parseSlotToken(no, toks[0]) };
}

// --- Conditions ------------------------------------------------------------

function parseCond(no, rest) {
  const toks = tokenize(no, rest);
  if (toks.length < 3) throw new SyntaxError_('INCOMPLETE COMPARISON', no);

  let i = 0;
  const left = parseValTokens(no, toks, i);
  i += consumed(toks, i);
  if (i >= toks.length) throw new SyntaxError_('MISSING COMPARISON OPERATOR', no);

  // NOT may sit before the operator (A NOT LESS B) or after it (A IS NOT B).
  let negate = false;
  if (toks[i] === 'NOT') {
    negate = true;
    i++;
  }
  const opTok = toks[i];
  if (!['IS', 'LESS', 'MORE'].includes(opTok)) {
    throw new SyntaxError_('EXPECTED IS LESS OR MORE', no);
  }
  i++;
  if (toks[i] === 'NOT') {
    negate = true;
    i++;
  }
  if (toks[i] === 'THAN') i++; // optional readability suffix (§4.45)

  if (i >= toks.length) throw new SyntaxError_('MISSING RIGHT OPERAND', no);
  const right = parseValTokens(no, toks, i);
  i += consumed(toks, i);

  if (i !== toks.length) throw new SyntaxError_('TRAILING TEXT IN COMPARISON', no);
  return { op: opTok, negate, left, right };
}

// ---------------------------------------------------------------------------
// Operand grammar
//   VAL   = NUM | SLOT | ['AT'] SLOT | RANDNO COUNT TO COUNT
//   COUNT = NUM | SLOT | ['AT'] SLOT
// RANDNO greedily takes 'COUNT TO COUNT', matching utterly flat precedence.
// ---------------------------------------------------------------------------

function parseValTokens(no, toks, at = 0) {
  const t = toks[at];
  if (t === undefined) throw new SyntaxError_('MISSING VALUE', no);

  if (t === 'RANDNO') {
    const a = parseCountTokens(no, toks.slice(at + 1));
    const usedA = countConsumed(toks.slice(at + 1));
    if (toks[at + 1 + usedA] !== 'TO') throw new SyntaxError_('RANDNO NEEDS TO', no);
    const bTok = at + 2 + usedA;
    const b = parseCountTokens(no, toks.slice(bTok));
    const usedB = countConsumed(toks.slice(bTok));
    if (toks[bTok + usedB] !== undefined && at + usedB + usedA + 2 < at) { /* unreachable */ }
    return { k: 'rand', min: a, max: b, used: 1 + usedA + 1 + usedB };
  }
  if (t === 'AT') {
    const inner = toks[at + 1];
    if (inner === undefined) throw new SyntaxError_('AT NEEDS A SLOT', no);
    return { k: 'at', slot: parseSlotToken(no, inner), used: 2 };
  }
  if (t === 'M') {
    const d = toks[at + 1];
    if (d === undefined || !isDigitToken(d)) throw new SyntaxError_('M MUST BE FOLLOWED BY DIGITS', no);
    return { k: 'num', v: -Number(d), used: 2 };
  }
  if (isDigitToken(t)) return { k: 'num', v: Number(t), used: 1 };
  if (isSlotToken(t)) return { k: 'slot', slot: parseSlotToken(no, t), used: 1 };
  throw new SyntaxError_(`BAD VALUE ${t}`, no);
}

function parseValRaw(no, rest) {
  const toks = tokenize(no, rest);
  const v = parseValTokens(no, toks);
  if (v.used !== toks.length) throw new SyntaxError_('TRAILING TEXT AFTER VALUE', no);
  return v;
}

function parseCountTokens(no, toks) {
  const t = toks[0];
  if (t === undefined) throw new SyntaxError_('MISSING VALUE', no);
  if (t === 'RANDNO') throw new SyntaxError_('RANDNO IS NOT ALLOWED HERE', no);
  if (t === 'AT') {
    const inner = toks[1];
    if (inner === undefined) throw new SyntaxError_('AT NEEDS A SLOT', no);
    return { k: 'at', slot: parseSlotToken(no, inner), used: 2 };
  }
  if (t === 'M') {
    const d = toks[1];
    if (d === undefined || !isDigitToken(d)) throw new SyntaxError_('M MUST BE FOLLOWED BY DIGITS', no);
    return { k: 'num', v: -Number(d), used: 2 };
  }
  if (isDigitToken(t)) return { k: 'num', v: Number(t), used: 1 };
  if (isSlotToken(t)) return { k: 'slot', slot: parseSlotToken(no, t), used: 1 };
  throw new SyntaxError_(`BAD VALUE ${t}`, no);
}

function parseCount(no, rest) {
  const toks = tokenize(no, rest);
  const v = parseCountTokens(no, toks);
  if (v.used !== toks.length) throw new SyntaxError_('TRAILING TEXT AFTER COUNT', no);
  return v;
}

function parseVal(no, rest) {
  return parseValRaw(no, rest);
}

function consumed(toks, at) {
  const v = parseValTokens(0, toks.slice(at));
  return v.used;
}

function countConsumed(toks) {
  return parseCountTokens(0, toks).used;
}

function isValTokens(toks) {
  try {
    const v = parseValTokens(0, toks);
    return v.used === toks.length;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Lexing helpers
// ---------------------------------------------------------------------------

function tokenize(no, rest) {
  return safeTokenize(rest);
}

/** Split off the first token, keeping the raw remainder untouched. */
function tokenizeSplitFirst(no, rest) {
  const m = /^\s*(\S+)([\s\S]*)$/.exec(rest);
  if (!m) return null;
  return { first: m[1], restText: m[2] };
}

function parseSlotToken(no, tok) {
  const m = /^IT(\d*)$/.exec(tok);
  if (!m) throw new SyntaxError_(`EXPECTED A SLOT, GOT ${tok}`, no);
  return m[1] === '' ? 1 : Number(m[1]);
}

// ---------------------------------------------------------------------------
// Chain linking (§2)
// Math lines with the same target at the same indent, adjacent after comments
// and blanks are removed, form one group. The parser records the group id and
// position so the runtime can snapshot V0 and reduce with PEMDAS.
// ---------------------------------------------------------------------------

function linkChainMarkers(prog) {
  let chainId = 0;

  // Each statement list is walked on its own: a chain never crosses a block.
  const walkList = (nodes) => {
    let prevMath = null;
    for (const node of nodes) {
      if (node.type === 'Math' && CHAIN_OPS.has(node.op)) {
        const continues = prevMath !== null && prevMath.slot === node.slot;
        if (!continues) {
          chainId++;
          prevMath = node;
          node.chainId = chainId;
          node.chainEnd = true; // assumed; cleared when the next math line extends it
        } else {
          prevMath.chainEnd = false;
          node.chainId = prevMath.chainId;
          node.chainEnd = true;
          prevMath = node;
        }
      } else {
        prevMath = null;
      }

      // Recurse into nested blocks, each with a fresh chain context.
      if (node.type === 'If') {
        for (const b of node.branches) walkList(b.body);
        if (node.else) walkList(node.else);
      }
      if (node.type === 'Loop') walkList(node.body);
      if (node.type === 'Btn') walkList(node.body);
      if (node.type === 'Row') walkList(node.children);
    }
  };

  walkList(prog.body);
  return prog;
}
