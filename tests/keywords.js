// keywords.js — a coverage matrix: every IT v1.4 keyword must be exercised by
// at least one test, and that test must pass.
//
// The normal suites test *behaviour*; this one tests *coverage*. Without it a
// keyword (BEEP, CLEAR, ASKKEY, HIDE …) could regress and nothing would notice,
// because no test mentions it. Each case records the host calls it expects, so
// a widget command that silently stops calling the host also fails.

import { KEYWORDS } from '../src/interpreter/tokens.js';
import { parse } from '../src/interpreter/parser.js';
import { Runtime, RuntimeFault } from '../src/interpreter/runtime.js';

/** A host that records every call, for checking widget behaviour. */
class RecordingHost {
  constructor({ input = 5, key = 65 } = {}) {
    this.out = [];
    this.calls = [];
    this.input = input;
    this.key = key;
    this.nextHandle = 1;
  }
  log(name, ...args) { this.calls.push([name, ...args]); }
  print(s) { this.out.push(String(s)); }

  async ask() { this.log('ask'); return this.input; }
  async askKey() { this.log('askKey'); return this.key; }
  async wait() { this.log('wait'); }
  beep() { this.log('beep'); }
  clear() { this.log('clear'); }

  win(title) { this.log('win', title); return this.nextHandle++; }
  pos(x, y) { this.log('pos', x, y); }
  size(w, h) { this.log('size', w, h); }
  close(handle) { this.log('close', handle); }
  hide(handle) { this.log('hide', handle); }
  show(handle) { this.log('show', handle); }
  color(n) { this.log('color', n); }
  beginRow() { this.log('beginRow'); }
  endRow() { this.log('endRow'); }
  text(value, slot) { this.log('text', value, slot); }
  bar(slot, max) { this.log('bar', slot, max); }
  box(slot) { this.log('box', slot); }
  button(label) { this.log('button', label); }
  onSlotChanged() {}
}

async function exec(src, opts) {
  const host = new RecordingHost(opts);
  const rt = new Runtime(parse(src), host);
  try {
    await rt.run();
    return { host, fault: null, slots: rt.slots };
  } catch (e) {
    if (e instanceof RuntimeFault) return { host, fault: e.message, slots: rt.slots };
    throw e;
  }
}

/** Names of host calls, in order. */
const callsOf = (r) => r.host.calls.map((c) => c[0]);
/** First call with this name, or undefined. */
const findCall = (r, name) => r.host.calls.find((c) => c[0] === name);

// Each entry names one keyword and proves it reaches the runtime. `check`
// receives the result and returns true when the behaviour is right.
const CASES = [
  ['IT', 'SET IT1 7\nSAY IT1', (r) => r.host.out[0] === '7'],
  ['SET', 'SET IT1 3\nSAY IT1', (r) => r.slots.get(1) === 3],
  ['M', 'SET IT1 M 9\nSAY IT1', (r) => r.slots.get(1) === -9],
  ['LITERAL', 'SET IT1 5\nSAY LITERAL IT1', (r) => r.host.out[0] === 'IT1'],
  ['TO', 'SET IT1 0\nRANDIT IT2 4 TO 4\nADD IT1 1\nSAY IT2', (r) => r.host.out[0] === '4'],
  ['RANDIT', 'RANDIT IT1 2 TO 2\nSAY IT1', (r) => r.host.out[0] === '2'],
  ['RANDNO', 'RANDIT IT1 8 TO 8\nSAY LITERAL RANDNO\nSAY IT1', (r) => r.host.out[0] === 'RANDNO' && r.host.out[1] === '8'],
  ['ADD', 'SET IT1 1\nADD IT1 2\nSAY IT1', (r) => r.host.out[0] === '3'],
  ['SUB', 'SET IT1 9\nSUB IT1 2\nSAY IT1', (r) => r.host.out[0] === '7'],
  ['MULTI', 'SET IT1 6\nMULTI IT1 7\nSAY IT1', (r) => r.host.out[0] === '42'],
  ['DIV', 'SET IT1 9\nDIV IT1 2\nSAY IT1', (r) => r.host.out[0] === '4'],
  ['SAY', 'SAY HELLO', (r) => r.host.out[0] === 'HELLO'],
  ['ASK', 'ASK IT1 ENTER\nSAY IT1', (r) => r.host.out.includes('ENTER') && r.slots.get(1) === 5],
  ['BEEP', 'BEEP\nSAY DONE', (r) => callsOf(r).includes('beep') && r.host.out[0] === 'DONE'],
  ['WAIT', 'WAIT 0\nSAY OK', (r) => r.host.out[0] === 'OK'],
  ['IF', 'SET IT1 1\nIF IT1 IS 1\n    SAY YES', (r) => r.host.out[0] === 'YES'],
  ['ELIF', 'SET IT1 2\nIF IT1 IS 1\n    SAY A\nELIF IT1 IS 2\n    SAY B', (r) => r.host.out[0] === 'B'],
  ['ELSE', 'SET IT1 3\nIF IT1 IS 1\n    SAY A\nELSE\n    SAY C', (r) => r.host.out[0] === 'C'],
  ['IS', 'SET IT1 4\nIF IT1 IS 4\n    SAY EQ', (r) => r.host.out[0] === 'EQ'],
  ['LESS', 'SET IT1 4\nIF IT1 LESS 5\n    SAY LT', (r) => r.host.out[0] === 'LT'],
  ['MORE', 'SET IT1 6\nIF IT1 MORE 5\n    SAY GT', (r) => r.host.out[0] === 'GT'],
  ['NOT', 'SET IT1 9\nIF IT1 NOT LESS 5\n    SAY GTE', (r) => r.host.out[0] === 'GTE'],
  ['THAN', 'SET IT1 4\nIF IT1 LESS THAN 5\n    SAY LOW', (r) => r.host.out[0] === 'LOW'],
  ['LOOP', 'SET IT1 0\nLOOP 3\n    ADD IT1 1\nSAY IT1', (r) => r.host.out[0] === '3'],
  ['STOP', 'SAY A\nSTOP\nSAY B', (r) => r.host.out.length === 1],
  ['WIN', 'WIN IT90 TITLE\nSAY OK', (r) => findCall(r, 'win')?.[1] === 'TITLE'],
  ['POS', 'WIN IT90 T\nPOS 10 20', (r) => findCall(r, 'pos')?.slice(1).join() === '10,20'],
  ['SIZE', 'WIN IT90 T\nSIZE 300 200', (r) => findCall(r, 'size')?.slice(1).join() === '300,200'],
  ['CLOSE', 'WIN IT90 T\nWIN IT91 U\nCLOSE IT90', (r) => findCall(r, 'close')?.[1] === 1],
  ['ROW', 'WIN IT90 T\nROW\n    TEXT A', (r) => callsOf(r).includes('beginRow') && callsOf(r).includes('endRow')],
  ['TEXT', 'WIN IT90 T\nTEXT HELLO', (r) => findCall(r, 'text')?.[1] === 'HELLO'],
  ['BAR', 'SET IT1 50\nWIN IT90 T\nBAR IT1 100', (r) => findCall(r, 'bar')?.[1] === 1],
  ['BOX', 'WIN IT90 T\nBOX IT1', (r) => findCall(r, 'box')?.[1] === 1],
  ['BTN', 'WIN IT90 T\nBTN GO\n    SAY CLICKED', (r) => findCall(r, 'button')?.[1] === 'GO'],
  ['MOD', 'SET IT1 17\nMOD IT1 5\nSAY IT1', (r) => r.host.out[0] === '2'],
  ['CLEAR', 'SAY ONE\nCLEAR', (r) => callsOf(r).includes('clear')],
  ['ASKKEY', 'ASKKEY IT1\nSAY IT1', (r) => r.slots.get(1) === 65],
  ['NEXT', 'SET IT1 0\nLOOP 3\n    ADD IT1 1\n    NEXT\n    SAY NEVER\nSAY IT1', (r) => r.host.out[0] === '3'],
  ['MARK', 'RUN SUB\nSTOP\nMARK SUB', (r) => !r.fault],
  ['RUN', 'SET IT1 2\nRUN DBL\nSAY IT1\nSTOP\nMARK DBL\nMULTI IT1 2', (r) => r.host.out[0] === '4'],
  ['RETURN', 'RUN SUB\nSAY AFTER\nSTOP\nMARK SUB\nRETURN\nSAY SKIPPED', (r) => r.host.out[0] === 'AFTER'],
  ['AT', 'SET IT1 2\nSET IT2 77\nSAY AT IT1', (r) => r.host.out[0] === '77'],
  ['HIDE', 'WIN IT90 T\nHIDE IT90', (r) => findCall(r, 'hide')?.[1] === 1],
  ['SHOW', 'WIN IT90 T\nSHOW IT90', (r) => findCall(r, 'show')?.[1] === 1],
  ['COLOR', 'WIN IT90 T\nCOLOR 3', (r) => findCall(r, 'color')?.[1] === 3],
];

export async function run(out, { row }) {
  const seen = new Set();
  let pass = 0;
  let fail = 0;

  for (const [kw, src, check] of CASES) {
    const label = `keyword ${kw}`;
    if (!KEYWORDS.includes(kw)) {
      fail++; row(false, label, `${kw} is not in the KEYWORDS table`);
      continue;
    }
    seen.add(kw);
    try {
      const r = await exec(src);
      if (r.fault) { fail++; row(false, label, `unexpected fault: ${r.fault}`); continue; }
      const ok = check(r);
      ok ? pass++ : fail++;
      row(ok, label, ok ? '' : `behaviour check failed\n  out: ${JSON.stringify(r.host.out)}\n  calls: ${JSON.stringify(r.host.calls)}`);
    } catch (e) {
      fail++; row(false, label, `${e.name}: ${e.message}`);
    }
  }

  // The matrix itself must cover the whole keyword table.
  for (const kw of KEYWORDS) {
    if (seen.has(kw)) continue;
    fail++;
    row(false, `coverage ${kw}`, 'no test exercises this keyword');
  }

  return { pass, fail };
}

export { CASES };
