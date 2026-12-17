// harness.mjs — Node test harness for the IT interpreter.
// Runs console-only programs and compares output. No Node on this machine,
// so this file is also the reference for what the IDE's self-test should do.

import { readFileSync } from 'node:fs';
import { parse, SyntaxError_ } from '../ide/src/interpreter/parser.js';
import { Runtime, RuntimeFault, formatInt } from '../ide/src/interpreter/runtime.js';

class ConsoleHost {
  constructor(inputs = []) {
    this.out = [];
    this.inputs = inputs;
    this.asked = 0;
  }
  print(s) { this.out.push(s); }
  async ask(prompt) {
    // ASK prompt already printed by the runtime; consume the next input.
    if (this.asked >= this.inputs.length) return 0;
    return this.inputs[this.asked++];
  }
  async askKey() { return 13; }
  async wait() {}
  beep() {}
  clear() {}
  win() { return 1; }
  pos() {}
  size() {}
  close() {}
  hide() {}
  show() {}
  color() {}
  beginRow() {}
  endRow() {}
  text() {}
  bar() {}
  box() {}
  button() {}
}

async function runFile(path, inputs = []) {
  const src = readFileSync(path, 'utf8');
  const prog = parse(src);
  const host = new ConsoleHost(inputs);
  const rt = new Runtime(prog, host);
  let result;
  try {
    result = await rt.run();
  } catch (e) {
    if (e instanceof RuntimeFault) {
      return { out: host.out, fault: e.message, code: 1, line: e.line };
    }
    throw e;
  }
  return { out: host.out, code: 0, slots: rt.slots, result };
}

const cases = [
  {
    name: 'chain: 10 + 3 then MULTI 4 = 46 (one chain)',
    src: 'SET IT1 10\nADD IT1 3\nMULTI IT1 4\nSAY IT1',
    expect: ['46'],
  },
  {
    name: 'chain broken by SAY: 13 then 52',
    src: 'SET IT1 10\nADD IT1 3\nSAY IT1\nMULTI IT1 4\nSAY IT1',
    expect: ['13', '52'],
  },
  {
    name: 'chain M example: -5+10, then MULTI -1 as a chain = M 15',
    src: 'SET IT1 M 5\nADD IT1 10\nMULTI IT1 M 1\nSAY IT1',
    expect: ['M 15'],
  },
  {
    name: 'DIV truncation in chain: 7/2*2 = 6',
    src: 'SET IT1 7\nDIV IT1 2\nMULTI IT1 2\nSAY IT1',
    expect: ['6'],
  },
  {
    name: 'MOD: 17 MOD 5 = 2',
    src: 'SET IT1 17\nMOD IT1 5\nSAY IT1',
    expect: ['2'],
  },
  {
    name: 'LITERAL prints token',
    src: 'SET IT1 42\nSAY IT1\nSAY LITERAL IT1',
    expect: ['42', 'IT1'],
  },
  {
    name: 'SAY with text containing keyword words prints verbatim',
    src: 'SAY TO THE MOON',
    expect: ['TO THE MOON'],
  },
  {
    name: 'hyphen in text is legal',
    src: 'SAY IT-OS KERNEL v4.0.1',
    expect: ['IT-OS KERNEL v4.0.1'],
  },
  {
    name: 'AT indirect read: IT1=10 then SAY AT IT1 -> 99',
    src: 'SET IT1 10\nSET IT10 99\nSAY AT IT1',
    expect: ['99'],
  },
  {
    name: 'IF NOT LESS means >=',
    src: 'SET IT1 20\nIF IT1 NOT LESS 20\n    SAY AT LEAST 20',
    expect: ['AT LEAST 20'],
  },
  {
    name: 'THAN suffix is a no-op',
    src: 'SET IT1 15\nIF IT1 LESS THAN 20\n    SAY LOW',
    expect: ['LOW'],
  },
  {
    name: 'STOP inside LOOP breaks only the loop',
    src: 'SET IT1 0\nLOOP 10\n    ADD IT1 1\n    IF IT1 IS 5\n        STOP\nSAY IT1',
    expect: ['5'],
  },
  {
    name: 'NEXT skips rest of iteration',
    src: 'SET IT1 0\nLOOP 5\n    ADD IT1 1\n    IF IT1 LESS 3\n        NEXT\n    SAY BIG\nSAY IT1',
    expect: ['BIG', 'BIG', 'BIG', '5'],
  },
  {
    name: 'MARK/RUN/RETURN',
    src: 'SET IT1 200\nRUN TAX\nSAY IT5\nSTOP\nMARK TAX\nMULTI IT1 15\nDIV IT1 100\nSET IT5 IT1',
    expect: ['30'],
  },
  {
    name: 'division by zero faults',
    src: 'SET IT1 5\nSET IT2 0\nDIV IT1 IT2',
    expectFault: 'RUNTIME FAULT DIVISION BY ZERO',
  },
  {
    name: 'bad pointer faults',
    src: 'SET IT1 0\nSAY AT IT1',
    expectFault: 'RUNTIME FAULT BAD POINTER',
  },
  {
    name: 'RANDNO range is inclusive and evaluated once',
    src: 'SET IT1 0\nLOOP 50\n    RANDIT IT2 1 TO 6\n    IF IT2 LESS 1\n        SET IT1 1\n    IF IT2 MORE 6\n        SET IT1 1\nSAY IT1',
    expect: ['0'],
  },
];

function normalize(out) {
  return out.map((s) => (s === undefined ? '' : String(s)));
}

let pass = 0;
let fail = 0;
for (const c of cases) {
  try {
    const prog = parse(c.src);
    const host = new ConsoleHost([]);
    const rt = new Runtime(prog, host);
    let fault = null;
    try {
      await rt.run();
    } catch (e) {
      if (e instanceof RuntimeFault) fault = e.message;
      else throw e;
    }
    if (c.expectFault) {
      if (fault === c.expectFault) { pass++; console.log(`PASS  ${c.name}`); }
      else { fail++; console.log(`FAIL  ${c.name}\n   expected fault ${c.expectFault}\n   got ${fault}`); }
      continue;
    }
    if (fault) { fail++; console.log(`FAIL  ${c.name}\n   unexpected ${fault}`); continue; }
    const got = normalize(host.out);
    if (JSON.stringify(got) === JSON.stringify(c.expect)) {
      pass++; console.log(`PASS  ${c.name}`);
    } else {
      fail++;
      console.log(`FAIL  ${c.name}\n   expected ${JSON.stringify(c.expect)}\n   got      ${JSON.stringify(got)}`);
    }
  } catch (e) {
    if (e instanceof SyntaxError_) {
      fail++; console.log(`SYNTAX ${c.name}: line ${e.line}: ${e.message}`);
    } else {
      fail++; console.log(`ERROR ${c.name}: ${e.stack}`);
    }
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
