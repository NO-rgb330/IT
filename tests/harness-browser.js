// harness-browser.js — browser version of the interpreter test suite.
import { parse, parseAll, SyntaxError_ } from '../src/interpreter/parser.js';
import { Runtime, RuntimeFault } from '../src/interpreter/runtime.js';
import { run as runKeywords } from './keywords.js';
import { run as runManual } from './manual.js';
import { run as runLint } from './lint.js';

class ConsoleHost {
  constructor() { this.out = []; }
  print(s) { this.out.push(String(s)); }
  async ask() { return 0; }
  async askKey() { return 13; }
  async wait() {}
  beep() {} clear() {}
  win() { return 1; } pos() {} size() {} close() {} hide() {} show() {} color() {}
  beginRow() {} endRow() {} text() {} bar() {} box() {} button() {}
}

const cases = [
  ['chain: 10 +3 then MULTI 4 = 22 (PEMDAS)', 'SET IT1 10\nADD IT1 3\nMULTI IT1 4\nSAY IT1', ['22']],
  ['chain broken by SAY: 13 then 52', 'SET IT1 10\nADD IT1 3\nSAY IT1\nMULTI IT1 4\nSAY IT1', ['13', '52']],
  ['chain M: M 15', 'SET IT1 M 5\nADD IT1 10\nMULTI IT1 M 1\nSAY IT1', ['M 15']],
  ['chain M corrected: M 5 / 5 / M 5', 'SET IT1 M 5\nSAY IT1\nADD IT1 10\nSAY IT1\nMULTI IT1 M 1\nSAY IT1', ['M 5', '5', 'M 5']],
  ['DIV truncation: 7/2*2 = 6', 'SET IT1 7\nDIV IT1 2\nMULTI IT1 2\nSAY IT1', ['6']],
  ['DIV trunc toward zero: M 7 / 2 = M 3', 'SET IT1 M 7\nDIV IT1 2\nSAY IT1', ['M 3']],
  ['MOD: 17 MOD 5 = 2', 'SET IT1 17\nMOD IT1 5\nSAY IT1', ['2']],
  ['MOD negative: M 7 MOD 2 = M 1', 'SET IT1 M 7\nMOD IT1 2\nSAY IT1', ['M 1']],
  ['MOD not a chain op: ends chain', 'SET IT1 4\nADD IT1 6\nMOD IT1 7\nSAY IT1', ['3']],
  ['LITERAL prints token', 'SET IT1 42\nSAY IT1\nSAY LITERAL IT1', ['42', 'IT1']],
  ['SAY text verbatim', 'SAY TO THE MOON', ['TO THE MOON']],
  ['hyphen in text legal', 'SAY IT-OS KERNEL v4.0.1', ['IT-OS KERNEL v4.0.1']],
  ['SAY number inline', 'SAY 17 MOD 5:', ['17 MOD 5:']],
  ['AT indirect read', 'SET IT1 10\nSET IT10 99\nSAY AT IT1', ['99']],
  ['uninitialized slot is 0', 'SAY IT99', ['0']],
  ['IT means IT1', 'SET IT 7\nSAY IT1', ['7']],
  ['IF NOT LESS means >=', 'SET IT1 20\nIF IT1 NOT LESS 20\n    SAY AT LEAST 20', ['AT LEAST 20']],
  ['THAN suffix no-op', 'SET IT1 15\nIF IT1 LESS THAN 20\n    SAY LOW', ['LOW']],
  ['IS NOT means !=', 'SET IT1 3\nIF IT1 IS NOT 4\n    SAY DIFF', ['DIFF']],
  ['ELIF/ELSE ordering', 'SET IT1 50\nIF IT1 MORE 80\n    SAY HIGH\nELIF IT1 MORE 40\n    SAY MID\nELSE\n    SAY LOW', ['MID']],
  ['STOP in LOOP breaks loop only', 'SET IT1 0\nLOOP 10\n    ADD IT1 1\n    IF IT1 IS 5\n        STOP\nSAY IT1', ['5']],
  ['STOP outside loop ends program', 'SAY A\nSTOP\nSAY B', ['A']],
  ['NEXT skips rest of iteration', 'SET IT1 0\nLOOP 5\n    ADD IT1 1\n    IF IT1 LESS 3\n        NEXT\n    SAY BIG\nSAY IT1', ['BIG', 'BIG', 'BIG', '5']],
  ['MARK/RUN/RETURN', 'SET IT1 200\nRUN TAX\nSAY IT5\nSTOP\nMARK TAX\nMULTI IT1 15\nDIV IT1 100\nSET IT5 IT1', ['30']],

  // Chain arithmetic regressions (§2): does the base join the product, or is
  // it its own additive term? Both readings are easy to get backwards.
  ['chain: MULTI then ADD starts from base', 'SET IT1 10\nMULTI IT1 3\nADD IT1 4\nSAY IT1', ['34']],
  ['chain: ADD closes base term, MULTI binds operand', 'SET IT1 10\nADD IT1 3\nMULTI IT1 4\nSAY IT1', ['22']],
  ['chain: SUB then MULTI applies to operand', 'SET IT1 20\nSUB IT1 5\nMULTI IT1 2\nSAY IT1', ['10']],
  ['chain: DIV truncates then ADD', 'SET IT1 24\nDIV IT1 2\nADD IT1 1\nSAY IT1', ['13']],
  ['chain: leading MULTI uses base', 'SET IT1 100\nMULTI IT1 2\nADD IT1 10\nSAY IT1', ['210']],
  ['chain: three additions', 'SET IT1 1\nADD IT1 2\nADD IT1 3\nSAY IT1', ['6']],
  ['chain: two subtractions', 'SET IT1 10\nSUB IT1 2\nSUB IT1 3\nSAY IT1', ['5']],
  ['chain: 7 DIV 2 MULTI 2', 'SET IT1 7\nDIV IT1 2\nMULTI IT1 2\nSAY IT1', ['6']],
  ['chain: §4.3 counter-example gives M 15', 'SET IT1 M 5\nADD IT1 10\nMULTI IT1 M 1\nSAY IT1', ['M 15']],
  ['RETURN outside sub acts like STOP', 'SAY A\nRETURN\nSAY B', ['A']],
  ['RANDNO bounds inclusive', 'SET IT1 0\nLOOP 200\n    RANDIT IT2 1 TO 6\n    IF IT2 LESS 1\n        SET IT1 1\n    IF IT2 MORE 6\n        SET IT1 1\nSAY IT1', ['0']],
  ['RANDNO swap when min>max', 'SET IT1 0\nLOOP 100\n    RANDIT IT2 10 TO 1\n    IF IT2 LESS 1\n        SET IT1 1\n    IF IT2 MORE 10\n        SET IT1 1\nSAY IT1', ['0']],
  ['LOOP count <= 0 runs zero times', 'SET IT1 5\nLOOP 0\n    SET IT1 9\nSAY IT1', ['5']],
  ['LOOP count evaluated once', 'SET IT1 5\nLOOP IT1\n    SUB IT1 1\nSAY IT1', ['0']],
  ['comments and blanks ignored', '# hi\nSET IT1 1\n\n   \n# again\nSAY IT1', ['1']],
  ['chain across comments (not split)', 'SET IT1 10\nADD IT1 3\n# comment\nMULTI IT1 4\nSAY IT1', ['22']],
];

const faults = [
  ['division by zero', 'SET IT1 5\nSET IT2 0\nDIV IT1 IT2', 'RUNTIME FAULT DIVISION BY ZERO'],
  ['modulo by zero', 'SET IT1 5\nMOD IT1 0', 'RUNTIME FAULT MODULO BY ZERO'],
  ['bad pointer', 'SET IT1 0\nSAY AT IT1', 'RUNTIME FAULT BAD POINTER'],
  ['unknown mark', 'RUN NOPE', 'RUNTIME FAULT UNKNOWN MARK'],
];

const syntax = [
  ['tab in indentation', 'IF 1 IS 1\n\tSAY X'],
  ['M5 is a syntax error', 'SET IT1 M5'],
  ['M not followed by digits', 'SET IT1 M IT2'],
  ['unknown keyword', 'FOO BAR'],
  ['ELIF without IF', 'ELIF 1 IS 1\n    SAY X'],
  ['bad indentation', 'IF 1 IS 1\n  SAY X'],
];

const out = document.getElementById('out');
let pass = 0, fail = 0;

function row(ok, name, detail) {
  const d = document.createElement('div');
  d.innerHTML = `<span class="${ok ? 'pass' : 'fail'}">${ok ? 'PASS' : 'FAIL'}</span> <span class="name">${name}</span>`
    + (detail ? `<pre>${detail}</pre>` : '');
  out.appendChild(d);
}

async function runProgram(src) {
  const prog = parse(src);
  const host = new ConsoleHost();
  const rt = new Runtime(prog, host);
  try {
    await rt.run();
    return { out: host.out, fault: null };
  } catch (e) {
    if (e instanceof RuntimeFault) return { out: host.out, fault: e.message };
    throw e;
  }
}

for (const [name, src, expect] of cases) {
  try {
    const r = await runProgram(src);
    if (r.fault) { fail++; row(false, name, `unexpected ${r.fault}`); continue; }
    const ok = JSON.stringify(r.out) === JSON.stringify(expect);
    ok ? pass++ : fail++;
    row(ok, name, ok ? '' : `expected ${JSON.stringify(expect)}\n     got ${JSON.stringify(r.out)}`);
  } catch (e) {
    fail++; row(false, name, `${e.name}: ${e.message}`);
  }
}

for (const [name, src, expect] of faults) {
  try {
    const r = await runProgram(src);
    const ok = r.fault === expect;
    ok ? pass++ : fail++;
    row(ok, name, ok ? '' : `expected ${expect}\n     got ${r.fault || '(no fault)'}`);
  } catch (e) {
    fail++; row(false, name, `${e.name}: ${e.message}`);
  }
}

for (const [name, src] of syntax) {
  try {
    parse(src);
    fail++; row(false, name, 'expected a syntax error, none raised');
  } catch (e) {
    const ok = e instanceof SyntaxError_;
    ok ? pass++ : fail++;
    row(ok, name, ok ? '' : `wrong error type: ${e.name}`);
  }
}

// Diagnostics: one pass must report every syntax error, not just the first.
{
  const src = 'FOO BAR\nSAY OK\nBAZ QUX\nIF 1 IS 1\n  SAY BAD\nSET IT1 4';
  const { errors } = parseAll(src);
  const lines = errors.map((e) => e.line);
  const ok = errors.length >= 3 && lines[0] === 1 && lines.includes(3);
  ok ? pass++ : fail++;
  row(ok, 'parser reports every syntax error', ok ? '' : `got ${errors.length}: ${JSON.stringify(errors)}`);

  // A clean program must yield no errors and still parse.
  const clean = parseAll('SAY HI\nSET IT1 4');
  const ok2 = clean.errors.length === 0 && clean.program?.body.length === 2;
  ok2 ? pass++ : fail++;
  row(ok2, 'parseAll accepts clean programs', ok2 ? '' : JSON.stringify(clean.errors));

  // parse() must keep its old throwing contract for the runtime.
  let threw = false;
  try { parse(src); } catch (e) { threw = e instanceof SyntaxError_ && e.line === 1; }
  threw ? pass++ : fail++;
  row(threw, 'parse() still throws on the first error');
}

// Coverage matrix: every keyword must be exercised by a passing test.
const kw = await runKeywords(out, { row });
pass += kw.pass;
fail += kw.fail;

// The embedded manual must stay in sync with the language.
const man = await runManual(out, { row });
pass += man.pass;
fail += man.fail;

// The linter must flag real mistakes and stay quiet on clean code.
const lin = await runLint(out, { row });
pass += lin.pass;
fail += lin.fail;

document.getElementById('sum').textContent = `${pass} passed, ${fail} failed`;
document.title = `${fail === 0 ? 'OK' : 'FAIL'} ${pass}/${pass + fail}`;
