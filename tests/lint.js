// lint.js — the linter must flag real mistakes and stay quiet on clean code.
// Every case is a whole program so the rules are exercised through parseAll.

import { lint } from '../src/docs/lint.js';

export async function run(out, { row }) {
  let pass = 0;
  let fail = 0;
  const check = (ok, name, detail = '') => {
    ok ? pass++ : fail++;
    row(ok, name, ok ? '' : detail);
  };

  /** Rules reported for a program, as "rule-ish" message prefixes. */
  const messages = (src) => lint(src).map((w) => w.message);

  // --- clean programs produce nothing -----------------------------------
  {
    const clean = [
      'SET IT1 5',
      'SAY IT1',
      'IF IT1 MORE 3',
      '    SAY BIG',
      'ELSE',
      '    SAY SMALL',
    ].join('\n');
    const got = messages(clean);
    check(got.length === 0, 'clean program has no warnings', JSON.stringify(got));
  }

  // A GUI program that opens its window first is clean too.
  {
    const gui = [
      'WIN IT1 Demo',
      'ROW',
      '    TEXT Hello IT1',
      '    BAR IT1 10',
      'STOP',
    ].join('\n');
    const got = messages(gui);
    check(got.length === 0, 'clean GUI program has no warnings', JSON.stringify(got));
  }

  // --- slot rules --------------------------------------------------------
  {
    const got = messages('SET IT3 10');
    check(got.some((m) => /IT3 is set but never used/.test(m)), 'unused slot is a hint', JSON.stringify(got));
  }
  {
    const got = messages('SAY IT4');
    check(got.some((m) => /IT4 is read before/.test(m)), 'read-before-set is flagged', JSON.stringify(got));
  }
  {
    // Reading before the first write is a real ordering bug.
    const got = messages('SAY IT2\nSET IT2 1');
    check(got.some((m) => /IT2 is read before/.test(m)), 'read before a later write is flagged', JSON.stringify(got));
  }

  // --- structural rules --------------------------------------------------
  {
    const got = messages('SAY A\nSTOP\nSAY B');
    check(got.some((m) => /unreachable/.test(m)), 'code after STOP is unreachable', JSON.stringify(got));
  }
  {
    const got = messages('IF 1 IS 1');
    check(got.some((m) => /empty IF body/.test(m)), 'empty IF body is flagged', JSON.stringify(got));
  }
  {
    const got = messages('LOOP 3\n    SAY X');
    check(got.some((m) => /LOOP body has no NEXT/.test(m)), 'LOOP without NEXT is flagged', JSON.stringify(got));
  }
  {
    // TEXT before any WIN can never be seen.
    const got = messages('TEXT orphan');
    check(got.some((m) => /TEXT outside WIN/.test(m)), 'widget before WIN is flagged', JSON.stringify(got));
  }
  {
    const got = messages('RUN NOWHERE\nSTOP');
    check(got.some((m) => /RUN NOWHERE: no matching MARK/.test(m)), 'RUN of a missing MARK is flagged', JSON.stringify(got));
  }
  {
    const got = messages('MARK UNUSED\nSAY X');
    check(got.some((m) => /MARK UNUSED is never RUN/.test(m)), 'unused MARK is a hint', JSON.stringify(got));
  }

  // --- a broken file is the parser's job, not ours ----------------------
  {
    const got = lint('THIS IS NOT IT');
    check(got.length === 0, 'syntax errors are not linted', JSON.stringify(got));
  }

  // --- warnings carry line numbers --------------------------------------
  {
    const w = lint('SET IT1 1\nSET IT2 2');
    check(w.length > 0 && w.every((x) => typeof x.line === 'number'), 'warnings have line numbers');
    check(w.every((x) => x.severity === 'warn' || x.severity === 'hint'), 'warnings have a severity');
  }

  return { pass, fail };
}
