// runtime.js — execute an IT AST.
// The runtime is deliberately host-agnostic: every side effect (console text,
// window creation, widget layout, blocking input) goes through `host`, so the
// same runtime drives the browser IDE and the Node test harness.

import { CHAIN_OPS } from './tokens.js';

export class RuntimeFault extends Error {
  constructor(message, line) {
    super(`RUNTIME FAULT ${message}`);
    this.name = 'ITRuntimeFault';
    this.fault = message;
    this.line = line;
    this.code = 1;
  }
}

const MAX_RUN_DEPTH = 32;
const COLORS = new Set([1, 2, 3, 4, 5, 6, 7]);

/** A signal that unwinds the interpreter loop without being an error. */
const SIGNAL = {
  STOP_LOOP: Symbol('stop-loop'),
  NEXT_LOOP: Symbol('next-loop'),
  STOP_PROGRAM: Symbol('stop-program'),
  RETURN: Symbol('return'),
};

export class Runtime {
  constructor(program, host) {
    this.program = program;
    this.host = host;
    this.slots = new Map();          // ITn -> integer (uninitialised reads as 0)
    this.marks = new Map();          // SUB name -> node index
    this.frames = [];                // RUN call stack
    this.lastValue = 0;              // text-widget update tracking
    this.chainState = new Map();     // chainId -> { base, ops }
    this.stepLimit = 0;
    this.steps = 0;
    this.halted = false;
    this.debug = null;               // attached by the Runner when debugging
    this.indexMarks();
  }

  indexMarks() {
    this.program.body.forEach((node, i) => {
      if (node.type === 'Mark') {
        if (this.marks.has(node.name)) {
          throw new RuntimeFault('DUPLICATE MARK', node.line);
        }
        this.marks.set(node.name, i + 1);
      }
    });
  }

  // --- slots ---------------------------------------------------------------

  get(n) {
    const v = this.slots.get(n);
    return v === undefined ? 0 : v;
  }

  set(n, v) {
    this.slots.set(n, v);
    this.host.onSlotChanged?.(n, v);
  }

  // --- operand evaluation --------------------------------------------------

  value(node, line) {
    switch (node.k) {
      case 'num': return node.v;
      case 'slot': return this.get(node.slot);
      case 'at': {
        const target = this.get(node.slot);
        if (target < 1) throw new RuntimeFault('BAD POINTER', line);
        return this.get(target);
      }
      case 'rand': {
        const lo = this.value(node.min, line);
        const hi = this.value(node.max, line);
        return randBetween(lo, hi);
      }
      default:
        throw new RuntimeFault(`BAD VALUE ${node.k}`, line);
    }
  }

  cond(c, line) {
    const l = this.value(c.left, line);
    const r = this.value(c.right, line);
    let ok;
    if (c.op === 'IS') ok = l === r;
    else if (c.op === 'LESS') ok = l < r;
    else ok = l > r;
    return c.negate ? !ok : ok;
  }

  // --- main loop -----------------------------------------------------------

  /**
   * Run the program. Returns a result object; throws RuntimeFault on faults.
   * `host.wait(seconds)` and `host.ask(...)` may be async.
   */
  async run() {
    try {
      await this.execList(this.program.body, { loopDepth: 0 });
    } catch (sig) {
      if (sig === SIGNAL.STOP_PROGRAM) return { kind: 'stop' };
      if (sig === SIGNAL.RETURN) return { kind: 'stop' }; // RETURN outside a sub acts like STOP
      if (typeof sig === 'symbol') return { kind: 'normal' };
      throw sig;
    }
    return { kind: 'normal' };
  }

  async execList(nodes, ctx) {
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (this.halted) throw SIGNAL.STOP_PROGRAM;
      this.steps++;
      if (this.steps > 5_000_000) throw new RuntimeFault('STEP LIMIT', node.line);
      await this.beforeStep(node);
      await this.exec(node, ctx);
    }
  }

  /**
   * Debugger pause point, called before every statement.
   * A no-op unless `this.debug` is attached (i.e. the program was started with
   * debugging on) and either a breakpoint is hit or a step was requested.
   */
  async beforeStep(node) {
    const d = this.debug;
    if (!d || this.halted) return;
    const line = node.line;

    // Profile mode records how often each line executes and never pauses.
    if (d.profile) {
      d.profile.set(line, (d.profile.get(line) ?? 0) + 1);
      return;
    }

    // Record a snapshot so the debugger can step *back* one statement.
    if (d.trail) {
      d.trail.push({ line, steps: this.steps, slots: new Map(this.slots) });
      if (d.trail.length > 400) d.trail.shift();
    }

    const atBreak = d.breakpoints.has(line) && d.skipLine !== line;
    if (!atBreak && !d.step) return;

    const reason = atBreak && !d.step ? 'breakpoint' : 'step';
    d.step = false;
    d.skipLine = line;
    d.paused = true;
    d.onPause?.({
      line,
      reason,
      steps: this.steps,
      slots: new Map(this.slots),
      canStepBack: (d.trail?.length ?? 0) > 1,
    });
    await new Promise((resolve) => { d.resume = resolve; });
    d.resume = null;
    d.paused = false;
    d.skipLine = null;
  }

  async exec(node, ctx) {
    const line = node.line;
    switch (node.type) {
      case 'Mark': return;

      case 'Set': {
        const v = this.value(node.value, line);
        this.set(node.slot, v);
        return;
      }

      case 'Randit': {
        const lo = this.value(node.min, line);
        const hi = this.value(node.max, line);
        this.set(node.slot, randBetween(lo, hi));
        return;
      }

      case 'Math': return this.execMath(node);

      case 'Say': return this.execSay(node);

      case 'Ask': {
        const text = node.prompt;
        if (text) this.host.print(text);
        const raw = await this.host.ask(node.prompt);
        this.set(node.slot, raw);
        return;
      }

      case 'AskKey': {
        const code = await this.host.askKey();
        this.set(node.slot, code);
        return;
      }

      case 'Beep': return this.host.beep?.();
      case 'Clear': return this.host.clear?.();
      case 'Wait': {
        const secs = this.value(node.value, line);
        if (secs > 0) await this.host.wait(secs);
        return;
      }

      case 'If': {
        for (const b of node.branches) {
          if (this.cond(b.cond, line)) return this.execList(b.body, ctx);
        }
        if (node.else) return this.execList(node.else, ctx);
        return;
      }

      case 'Loop': {
        const n = this.value(node.count, line);
        const inner = { ...ctx, loopDepth: ctx.loopDepth + 1 };
        for (let k = 0; k < n; k++) {
          try {
            await this.execList(node.body, inner);
          } catch (sig) {
            if (sig === SIGNAL.NEXT_LOOP) continue;
            if (sig === SIGNAL.STOP_LOOP) break;
            throw sig;
          }
        }
        return;
      }

      case 'Stop':
        if (ctx.loopDepth > 0) throw SIGNAL.STOP_LOOP;
        throw SIGNAL.STOP_PROGRAM;

      case 'Next':
        if (ctx.loopDepth > 0) throw SIGNAL.NEXT_LOOP;
        return; // outside a loop, NEXT does nothing

      case 'Return':
        if (this.frames.length > 0) throw SIGNAL.RETURN;
        throw SIGNAL.STOP_PROGRAM;

      case 'Run': return this.execRun(node);

      // Window commands. The host contract is fixed and documented in
      // src/ui/preview.js: win(title), pos(x,y), size(w,h), close(handle),
      // hide(handle), show(handle), color(n), beginRow/endRow,
      // text(value, slot), bar(slot,max), box(slot), button(label,node).
      case 'Win': {
        const handle = this.host.win(node.title);
        this.set(node.slot, handle);
        return;
      }
      case 'Pos': {
        const x = this.value(node.x, line);
        const y = this.value(node.y, line);
        return this.host.pos(x, y);
      }
      case 'Size': {
        const w = this.value(node.w, line);
        const h = this.value(node.h, line);
        if (w < 1 || h < 1) throw new RuntimeFault('BAD SIZE', line);
        return this.host.size(w, h);
      }
      case 'Close': {
        const handle = node.slot === null ? null : this.get(node.slot);
        return this.host.close(handle);
      }
      case 'Hide': return this.host.hide(this.get(node.slot));
      case 'Show': return this.host.show(this.get(node.slot));

      case 'Color': {
        const c = this.value(node.value, line);
        if (!COLORS.has(c)) throw new RuntimeFault('BAD COLOR', line);
        return this.host.color(c);
      }

      case 'Row': {
        this.host.beginRow();
        try {
          await this.execList(node.children, ctx);
        } finally {
          this.host.endRow();
        }
        return;
      }

      case 'Text': {
        // Static text prints verbatim; a bare single ITn token is a live readout.
        if (node.isText) return this.host.text(node.verbatim);
        const toks = node.verbatim.trim().split(/\s+/);
        if (toks.length === 1 && /^IT\d*$/.test(toks[0])) {
          const n = toks[0] === 'IT' ? 1 : Number(toks[0].slice(2));
          return this.host.text(null, n, this);
        }
        return this.host.text(node.verbatim);
      }

      case 'Bar': {
        const max = this.value(node.max, line);
        if (max < 1) throw new RuntimeFault('BAD BAR MAX', line);
        return this.host.bar(node.slot, max, this);
      }

      case 'Box': return this.host.box(node.slot, this);

      case 'Btn': return this.host.button(node.label, node);

      case 'Elif':
      case 'Else':
        throw new RuntimeFault('MISPLACED BRANCH', line);

      default:
        throw new RuntimeFault(`UNKNOWN NODE ${node.type}`, line);
    }
  }

  async execSay(node) {
    if (node.isText) {
      return this.host.print(node.verbatim);
    }
    const toks = node.verbatim.trim().split(/\s+/);
    // A single ITn token: dereference. Otherwise print verbatim.
    if (toks.length === 1 && /^IT\d*$/.test(toks[0])) {
      const n = toks[0] === 'IT' ? 1 : Number(toks[0].slice(2));
      return this.host.print(formatInt(this.get(n)), n);
    }
    const v = this.evalSayVal(node.verbatim, node.line);
    if (v === null) return this.host.print(node.verbatim);
    return this.host.print(formatInt(v));
  }

  /** Evaluate a bare VAL used as a SAY argument, or null to print verbatim. */
  evalSayVal(text, line) {
    try {
      const toks = text.trim().split(/\s+/);
      const v = evalTokens(toks, this, line);
      return v === undefined ? null : v;
    } catch (e) {
      // A syntax-shaped failure means "this is plain text". A runtime fault
      // (bad pointer) must still halt the program.
      if (e instanceof RuntimeFault) throw e;
      return null;
    }
  }

  // --- math chains (§2) ----------------------------------------------------

  execMath(node) {
    const line = node.line;

    // MOD is not a chain operator (§4.34): it ends any open chain and
    // computes directly against the current slot value.
    if (node.op === 'MOD') {
      const divisor = this.value(node.value, line);
      if (divisor === 0) throw new RuntimeFault('MODULO BY ZERO', line);
      this.set(node.slot, truncMod(this.get(node.slot), divisor));
      return;
    }

    let state = this.chainState.get(node.chainId);
    if (!state) {
      state = { base: this.get(node.slot), ops: [] };
      this.chainState.set(node.chainId, state);
    }
    // Operands are evaluated once, in source order, at chain start.
    const operand = this.value(node.value, line);
    state.ops.push({ op: node.op, val: operand });

    const isLast = node.chainEnd !== false;
    if (!isLast) return;

    this.chainState.delete(node.chainId);
    this.set(node.slot, reduceChain(state.base, state.ops, line));
  }

  // --- RUN / MARK ----------------------------------------------------------

  async execRun(node) {
    const target = this.marks.get(node.name);
    if (target === undefined) throw new RuntimeFault('UNKNOWN MARK', node.line);
    if (this.frames.length >= MAX_RUN_DEPTH) throw new RuntimeFault('RUN DEPTH', node.line);

    this.frames.push({ name: node.name, line: node.line });
    try {
      // A subroutine is the program body from the MARK line onward. Normal
      // top-to-bottom execution ends it at RETURN, at STOP, or at end of file.
      await this.execList(this.program.body.slice(target), { loopDepth: 0 });
    } catch (sig) {
      if (sig === SIGNAL.RETURN) return;           // normal subroutine exit
      if (sig === SIGNAL.STOP_LOOP) return;        // stray STOP outside a loop
      if (sig === SIGNAL.NEXT_LOOP) return;        // stray NEXT outside a loop
      throw sig;                                    // StopProgram or a fault
    } finally {
      this.frames.pop();
    }
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function formatInt(v) {
  return v < 0 ? `M ${Math.abs(v)}` : String(v);
}

/** Remainder that truncates toward zero, so the sign follows the dividend. */
export function truncMod(a, b) {
  if (b === 0) throw new RuntimeFault('MODULO BY ZERO', 0);
  return a - Math.trunc(a / b) * b;
}

export function randBetween(lo, hi) {
  if (lo > hi) [lo, hi] = [hi, lo];
  return lo + Math.floor(currentRandom() * (hi - lo + 1));
}

// --- deterministic RNG -----------------------------------------------------
// RANDIT/RANDNO draw from `currentRandom`. By default that is Math.random;
// a seeded run swaps in mulberry32 so a failing program reproduces exactly.

let seeded = null;

export function currentRandom() {
  return seeded ? seeded() : Math.random();
}

/** Put back a generator returned by seedRandom (null = unseeded). */
export function setRandom(fn) {
  seeded = typeof fn === 'function' ? fn : null;
}

/** Install a seeded generator. Returns the previous one (null = unseeded). */
export function seedRandom(seed) {
  const prev = seeded;
  if (seed === null || seed === undefined) { seeded = null; return prev; }
  let a = (Number(seed) >>> 0) || 1;
  seeded = () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return prev;
}

/**
 * PEMDAS over a snapshot base and a list of {op, val}.
 * MULTI and DIV bind tighter than ADD and SUB; equal precedence goes
 * left-to-right. DIV truncates toward zero at the moment it is reduced.
 */
export function reduceChain(base, ops, line = 0) {
  // A chain is a flat PEMDAS expression: base and each operand are *atoms*.
  // ADD/SUB separate additive terms; MULTI/DIV bind tighter and apply to the
  // atom they follow. Accumulate [base, ops...] as a term list where each term
  // is a signed product.
  const terms = []; // { sign, value }
  let sign = 1;
  let product = base; // the term currently being built, starts from the base

  for (const { op, val } of ops) {
    if (op === 'ADD' || op === 'SUB') {
      // Close the current term and start a new one from this operand.
      terms.push({ sign, value: product });
      sign = op === 'ADD' ? 1 : -1;
      product = val;
    } else if (op === 'MULTI') {
      product *= val;
    } else if (op === 'DIV') {
      if (val === 0) throw new RuntimeFault('DIVISION BY ZERO', line);
      product = Math.trunc(product / val);
    }
  }
  terms.push({ sign, value: product });

  let total = 0;
  for (const t of terms) total += t.sign * t.value;
  return total;
}

/**
 * Evaluation of a flat VAL token list (used by SAY). Mirrors parser grammar
 * without difficulty: returns undefined when the tokens are not a VAL.
 */
function evalTokens(toks, rt, line) {
  const v = parseValLoose(toks, 0, rt, line);
  if (!v || v.used !== toks.length) return undefined;
  return v.value;
}

function parseValLoose(toks, at, rt, line) {
  const t = toks[at];
  if (t === undefined) return null;
  if (t === 'RANDNO') {
    const a = parseCountLoose(toks, at + 1, rt, line);
    if (!a) return null;
    if (toks[at + 1 + a.used] !== 'TO') return null;
    const b = parseCountLoose(toks, at + 2 + a.used, rt, line);
    if (!b) return null;
    return { value: randBetween(a.value, b.value), used: a.used + b.used + 2 };
  }
  const c = parseCountLoose(toks, at, rt, line);
  return c;
}

function parseCountLoose(toks, at, rt, line) {
  const t = toks[at];
  if (t === undefined) return null;
  if (t === 'AT') {
    const s = toks[at + 1];
    const m = s && /^IT(\d*)$/.exec(s);
    if (!m) return null;
    const ptr = rt.get(m[1] === '' ? 1 : Number(m[1]));
    if (ptr < 1) throw new RuntimeFault('BAD POINTER', line);
    return { value: rt.get(ptr), used: 2 };
  }
  if (t === 'M') {
    const d = toks[at + 1];
    if (!d || !/^\d+$/.test(d)) return null;
    return { value: -Number(d), used: 2 };
  }
  if (/^\d+$/.test(t)) return { value: Number(t), used: 1 };
  const m = /^IT(\d*)$/.exec(t);
  if (m) return { value: rt.get(m[1] === '' ? 1 : Number(m[1])), used: 1 };
  return null;
}

export { SIGNAL };
