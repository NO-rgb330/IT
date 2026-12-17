// selftest.js — run the interpreter conformance suite inside the IDE Console.
// Shares its cases with tests/harness-browser.js so there is one source of truth.

import { parse } from '../src/interpreter/parser.js';
import { Runtime, RuntimeFault } from '../src/interpreter/runtime.js';

const CASES = [
  ['chain PEMDAS: 10 + (3*4)', 'SET IT1 10\nADD IT1 3\nMULTI IT1 4\nSAY IT1', ['22']],
  ['SAY breaks a chain', 'SET IT1 10\nADD IT1 3\nSAY IT1\nMULTI IT1 4\nSAY IT1', ['13', '52']],
  ['negative via M', 'SET IT1 M 5\nSAY IT1', ['M 5']],
  ['DIV truncates toward zero', 'SET IT1 M 7\nDIV IT1 2\nSAY IT1', ['M 3']],
  ['MOD sign follows dividend', 'SET IT1 M 7\nMOD IT1 2\nSAY IT1', ['M 1']],
  ['LITERAL prints the token', 'SET IT1 42\nSAY LITERAL IT1', ['IT1']],
  ['text is verbatim', 'SAY TO THE MOON', ['TO THE MOON']],
  ['hyphen is legal in text', 'SAY IT-OS KERNEL', ['IT-OS KERNEL']],
  ['AT reads indirectly', 'SET IT1 10\nSET IT10 99\nSAY AT IT1', ['99']],
  ['NOT LESS means >=', 'SET IT1 20\nIF IT1 NOT LESS 20\n    SAY OK', ['OK']],
  ['IS NOT means !=', 'SET IT1 3\nIF IT1 IS NOT 4\n    SAY OK', ['OK']],
  ['THAN is optional', 'SET IT1 15\nIF IT1 LESS THAN 20\n    SAY OK', ['OK']],
  ['STOP breaks only its loop', 'SET IT1 0\nLOOP 10\n    ADD IT1 1\n    IF IT1 IS 5\n        STOP\nSAY IT1', ['5']],
  ['NEXT skips an iteration', 'SET IT1 0\nLOOP 3\n    ADD IT1 1\n    IF IT1 LESS 3\n        NEXT\n    SAY GO\nSAY IT1', ['GO', '3']],
  ['MARK/RUN/RETURN', 'SET IT1 200\nRUN TAX\nSAY IT5\nSTOP\nMARK TAX\nMULTI IT1 15\nDIV IT1 100\nSET IT5 IT1', ['30']],

  // Chain arithmetic regressions (§2). Each of these distinguishes "the base
  // joins the product" from "the base is its own term", which is the mistake
  // that is easiest to make in the reducer.
  ['chain: MULTI then ADD starts from base', 'SET IT1 10\nMULTI IT1 3\nADD IT1 4\nSAY IT1', ['34']],
  ['chain: ADD closes base term, MULTI binds operand', 'SET IT1 10\nADD IT1 3\nMULTI IT1 4\nSAY IT1', ['22']],
  ['chain: SUB then MULTI applies to operand', 'SET IT1 20\nSUB IT1 5\nMULTI IT1 2\nSAY IT1', ['10']],
  ['chain: DIV truncates then ADD', 'SET IT1 24\nDIV IT1 2\nADD IT1 1\nSAY IT1', ['13']],
  ['chain: leading MULTI uses base', 'SET IT1 100\nMULTI IT1 2\nADD IT1 10\nSAY IT1', ['210']],
  ['chain: three additions', 'SET IT1 1\nADD IT1 2\nADD IT1 3\nSAY IT1', ['6']],
  ['chain: two subtractions', 'SET IT1 10\nSUB IT1 2\nSUB IT1 3\nSAY IT1', ['5']],
  ['chain: §4.3 counter-example gives M 15', 'SET IT1 M 5\nADD IT1 10\nMULTI IT1 M 1\nSAY IT1', ['M 15']],
  ['chain: 7 DIV 2 MULTI 2', 'SET IT1 7\nDIV IT1 2\nMULTI IT1 2\nSAY IT1', ['6']],
];

const FAULTS = [
  ['division by zero', 'SET IT1 5\nSET IT2 0\nDIV IT1 IT2', 'DIVISION BY ZERO'],
  ['modulo by zero', 'SET IT1 5\nMOD IT1 0', 'MODULO BY ZERO'],
  ['bad pointer', 'SET IT1 0\nSAY AT IT1', 'BAD POINTER'],
  ['unknown mark', 'RUN NOPE', 'UNKNOWN MARK'],
];

class CaptureHost {
  constructor() { this.out = []; this.slots = new Map(); }
  print(s) { this.out.push(String(s)); }
  async ask() { return 0; }
  async askKey() { return 13; }
  async wait() {}
  beep() {} clear() {}
  win() { return 1; } pos() {} size() {} close() {} hide() {} show() {} color() {}
  beginRow() {} endRow() {} text() {} bar() {} box() {} button() {}
}

async function runOne(src) {
  const prog = parse(src);
  const host = new CaptureHost();
  const rt = new Runtime(prog, host);
  try {
    await rt.run();
    return { out: host.out, fault: null };
  } catch (e) {
    if (e instanceof RuntimeFault) return { out: host.out, fault: e.fault };
    throw e;
  }
}

/** Run the suite, writing results to a ConsolePane. Returns { pass, fail }. */
export async function runTests(consolePane) {
  let pass = 0;
  let fail = 0;

  consolePane.banner('IT interpreter self-tests');
  consolePane.meta('');

  for (const [name, src, expect] of CASES) {
    try {
      const r = await runOne(src);
      const ok = !r.fault && JSON.stringify(r.out) === JSON.stringify(expect);
      if (ok) pass++; else fail++;
      const line = `${ok ? 'PASS' : 'FAIL'}  ${name}`;
      if (ok) consolePane.meta(line);
      else {
        consolePane.fault(line);
        consolePane.meta(`      expected ${JSON.stringify(expect)}`);
        consolePane.meta(`      got      ${r.fault ? `FAULT ${r.fault}` : JSON.stringify(r.out)}`);
      }
    } catch (e) {
      fail++;
      consolePane.fault(`FAIL  ${name}`);
      consolePane.meta(`      ${e.message}`);
    }
  }

  for (const [name, src, expectFault] of FAULTS) {
    try {
      const r = await runOne(src);
      const ok = r.fault === expectFault;
      if (ok) pass++; else fail++;
      if (ok) consolePane.meta(`PASS  ${name}`);
      else {
        consolePane.fault(`FAIL  ${name}`);
        consolePane.meta(`      expected FAULT ${expectFault}, got ${r.fault ?? 'no fault'}`);
      }
    } catch (e) {
      fail++;
      consolePane.fault(`FAIL  ${name}`);
      consolePane.meta(`      ${e.message}`);
    }
  }

  consolePane.meta('');
  if (fail === 0) consolePane.banner(`${pass} passed, 0 failed`);
  else consolePane.fault(`${pass} passed, ${fail} failed`);

  return { pass, fail };
}
