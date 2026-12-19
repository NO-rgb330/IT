// lint.js — style and correctness warnings over an IT program's AST.
// Distinct from the parser: these are *valid* programs that probably
// aren't what the author meant. Every rule is listed in `RULES` below.

import { parseAll } from '../interpreter/parser.js';

/**
 * Each warning is { line, message, severity: 'warn' | 'hint' }.
 * Kept deliberately conservative: a linter that cries wolf gets turned off.
 */
export const RULES = {
  'slot-unused': 'A slot is written but never read.',
  'slot-never-set': 'A slot is read before anything writes it.',
  'dead-code': 'Statements after an unconditional STOP can never run.',
  'empty-body': 'A block (IF / LOOP / ROW / BTN) has no statements.',
  'row-outside-win': 'ROW / TEXT / BAR / BOX only draw inside a WIN.',
  'mark-never-run': 'A MARK is defined but no RUN calls it.',
  'run-unknown-mark': 'RUN names a MARK that does not exist.',
  'loop-no-next': 'A LOOP body has no NEXT.',
};

const WIDGET = new Set(['Row', 'Text', 'Bar', 'Box', 'Btn']);

/** Walk every statement, including block bodies. */
function walk(nodes, fn, ctx) {
  for (const node of nodes) {
    if (!node) continue;
    fn(node, ctx);
    const kids = [];
    if (node.body) kids.push(node.body);
    if (node.then) kids.push(node.then);
    if (node.else) kids.push(node.else);
    if (node.children) kids.push(node.children);
    if (node.branches) for (const b of node.branches) kids.push(b.body);
    for (const k of kids) if (Array.isArray(k)) walk(k, fn, ctx);
  }
}

/** Slots read or written by one node. */
function slotsOf(node) {
  const read = [];
  const write = [];
  const pushRead = (v) => {
    if (typeof v === 'number') read.push(v);
    else if (typeof v === "string" && /^IT\d*$/.test(v)) read.push(v === "IT" ? 1 : Number(v.slice(2)) || 1);
    else if (v && v.k === 'slot') read.push(v.slot);
  };
  const pushWrite = (v) => { if (typeof v === 'number') write.push(v); else if (v && v.k === 'slot') write.push(v.slot); };

  switch (node.type) {
    case 'Set': pushWrite(node.slot); pushRead(node.value); break;
    case 'Math': pushWrite(node.slot); pushRead(node.value); break;
    case 'Randit': pushWrite(node.slot); pushRead(node.min); pushRead(node.max); break;
    case 'Ask': pushWrite(node.slot); break;
    case 'AskKey': pushWrite(node.slot); break;
    case 'Win': pushWrite(node.slot); break;
    case 'Pos': pushRead(node.x); pushRead(node.y); break;
    case 'Size': pushRead(node.w); pushRead(node.h); break;
    case 'Close': pushRead(node.slot); break;
    case 'Hide': case 'Show': case 'Box': pushRead(node.slot); break;
    case 'Color': pushRead(node.value); break;
    case 'Bar': pushRead(node.slot); pushRead(node.max); break;
    case 'Wait': pushRead(node.value); break;
    case 'Loop': pushRead(node.count); break;
    case "Text": if (!node.isText) pushRead(node.verbatim); if (node.slot) pushRead(node.slot); break;
    case "Say": if (!node.isText) pushRead(node.verbatim); break;
    case 'If': case 'Elif': pushRead(node.cond); break;
    default: break;
  }
  // Chains attach operands to the node they follow.
  for (const op of node.ops ?? []) pushRead(op.val);
  return { read, write };
}

/** Condition operands, which live in a small {left, op, right} shape. */
function condSlots(node) {
  const c = node.cond;
  if (!c) return [];
  return [c.left, c.right].filter((v) => v && v.k === 'slot').map((v) => v.slot);
}

/**
 * Lint a source string.
 * @returns {{line:number, message:string, severity:string}[]}
 */
export function lint(source) {
  const { program, errors } = parseAll(source);
  if (errors.length || !program) return [];   // syntax errors are the parser's job

  const warnings = [];
  const warn = (line, message, severity = 'warn') => warnings.push({ line, message, severity });

  // --- pass 1: slot use counts -------------------------------------------
  const written = new Map();   // slot -> first line written
  const read = new Map();      // slot -> first line read
  walk(program.body, (node) => {
    const { read: r, write: w } = slotsOf(node);
    for (const n of w) if (!written.has(n)) written.set(n, node.line);
    for (const n of [...r, ...condSlots(node)]) if (!read.has(n)) read.set(n, node.line);
  });
  for (const [n, line] of written) {
    if (!read.has(n)) warn(line, `IT${n} is set but never used`, 'hint');
  }
  for (const [n, line] of read) {
    if (!written.has(n) || written.get(n) > line) warn(line, `IT${n} is read before it is ever set`);
  }

  // --- pass 2: structural rules ------------------------------------------
  const marks = new Set();
  const runs = new Set();
  walk(program.body, (node) => {
    if (node.type === 'Mark') marks.add(node.name);
    if (node.type === 'Run') runs.add(node.name);
  });
  const byType = (type, set, message, severity) => {
    walk(program.body, (node) => {
      if (node.type === type && !set.has(node.name)) warn(node.line, message(node.name), severity);
    });
  };
  byType('Run', marks, (n) => `RUN ${n}: no matching MARK`, 'warn');
  byType('Mark', runs, (n) => `MARK ${n} is never RUN`, 'hint');

  // --- pass 3: per-block rules -------------------------------------------
  const checkBlock = (nodes, { inWin = false } = {}) => {
    if (!nodes) return;
    let stopped = false;
    let sawWin = inWin;
    for (const node of nodes) {
      if (stopped) {
        warn(node.line, 'unreachable: after STOP');
        break;
      }
      if (node.type === 'Stop') stopped = true;
      if (node.type === 'Win') sawWin = true;

      if (WIDGET.has(node.type) && !sawWin) {
        warn(node.line, `${node.type.toUpperCase()} outside WIN has no effect`);
      }
      if (node.type === 'Loop' && !(node.body ?? []).some((k) => k.type === 'Next')) {
        warn(node.line, 'LOOP body has no NEXT', 'hint');
      }

      // Blocks that parse but hold nothing are almost always a mistake.
      for (const [key, label] of [['body', 'block'], ['then', 'IF'], ['else', 'ELSE'], ['children', 'ROW']]) {
        if (Array.isArray(node[key]) && node[key].length === 0) {
          warn(node.line, `empty ${label} body`, 'hint');
        }
      }
      for (const b of node.branches ?? []) {
        if (b.body.length === 0) warn(node.line, `empty ${b.kind.toUpperCase()} body`, 'hint');
      }

      // Recurse, carrying whether a WIN has already been opened.
      if (node.body) checkBlock(node.body, { inWin: sawWin });
      if (node.then) checkBlock(node.then, { inWin: sawWin });
      if (node.else) checkBlock(node.else, { inWin: sawWin });
      if (node.children) checkBlock(node.children, { inWin: sawWin });
      for (const b of node.branches ?? []) checkBlock(b.body, { inWin: sawWin });
    }
  };
  checkBlock(program.body);

  // --- dedupe + sort -----------------------------------------------------
  const seen = new Set();
  const out = [];
  for (const w of warnings) {
    const key = `${w.line}|${w.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(w);
  }
  out.sort((a, b) => a.line - b.line || a.message.localeCompare(b.message));
  return out;
}
