// vfs-shell-tests.js — verify VFS + shell in the browser (IndexedDB works here).
import { VFS, ROOT, seedIfEmpty } from '../src/fs/vfs.js';
import { Shell } from '../src/shell/shell.js';

const out = document.getElementById('out');
let pass = 0, fail = 0;

function row(ok, name, detail) {
  const d = document.createElement('div');
  d.innerHTML = `<span class="${ok ? 'pass' : 'fail'}">${ok ? 'PASS' : 'FAIL'}</span> <span class="name">${name}</span>`
    + (detail ? `<pre>${detail}</pre>` : '');
  out.appendChild(d);
}

function eq(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  row(ok, name, ok ? '' : `expected ${JSON.stringify(want)}\n     got ${JSON.stringify(got)}`);
}

const vfs = await VFS.open();

// These tests wipe and repopulate the database, which is the same one the IDE
// uses. Snapshot the user's project first and put it back at the end, so
// running the suite never costs anyone their files.
const snapshot = await vfs.exportAll();
const seededBefore = await vfs.getMeta('seeded');

await vfs.reset();

// --- basic tree ---
await vfs.mkdir(ROOT, true);
await vfs.mkdir('/home/user/proj/src', true);
await vfs.writeFile('/home/user/proj/src/main.it', 'SET IT1 5\nSAY IT1\n');
eq('file exists', await vfs.exists('/home/user/proj/src/main.it'), true);
eq('isDir', await vfs.isDir('/home/user/proj'), true);
eq('list src', (await vfs.list('/home/user/proj/src')).map((n) => n.name), ['main.it']);
eq('file size', (await vfs.get('/home/user/proj/src/main.it')).size, 18);

// --- shell with pipes / redirect ---
function makeShell() {
  const prints = [];
  const ctx = {
    vfs,
    cwd: ROOT,
    env: { HOME: ROOT, USER: 'user', SHELL: '/bin/it-sh' },
    history: [],
    print: (s) => prints.push(s),
    clear: () => { prints.length = 0; },
  };
  const shell = new Shell(ctx);
  return { shell, ctx, prints };
}

{
  const { shell, ctx, prints } = makeShell();
  await shell.run('cd proj');
  eq('cd sets cwd', ctx.cwd, '/home/user/proj');

  prints.length = 0;
  await shell.run('ls src');
  eq('ls src', prints, ['main.it']);

  prints.length = 0;
  await shell.run('cat src/main.it');
  eq('cat file', prints, ['SET IT1 5', 'SAY IT1']);

  prints.length = 0;
  await shell.run('echo hello world > note.txt');
  eq('redirect creates file', (await vfs.get('/home/user/proj/note.txt')).content, 'hello world');

  prints.length = 0;
  await shell.run('echo again >> note.txt');
  eq('append redirect', (await vfs.get('/home/user/proj/note.txt')).content, 'hello world\nagain');

  prints.length = 0;
  await shell.run('cat src/main.it | grep SAY');
  eq('pipe to grep', prints, ['SAY IT1']);

  prints.length = 0;
  await shell.run('ls src | wc -l');
  eq('pipe to wc', prints, ['1 main.it' === '' ? '' : '1']);

  prints.length = 0;
  await shell.run('false && echo nope');
  eq('&& short-circuits on failure', prints, []);

  prints.length = 0;
  await shell.run('true && echo yes');
  eq('&& runs on success', prints, ['yes']);

  prints.length = 0;
  await shell.run('false || echo fallback');
  eq('|| runs on failure', prints, ['fallback']);
}

// --- mkdir -p / rm -r ---
{
  const { shell } = makeShell();
  await shell.run('mkdir -p a/b/c');
  eq('mkdir -p', await vfs.isDir('/home/user/a/b/c'), true);
  await shell.run('echo x > a/b/c/f.txt');
  await shell.run('rm -r a');
  eq('rm -r removes tree', await vfs.exists('/home/user/a'), false);
}

// --- mv / cp ---
{
  const { shell } = makeShell();
  await vfs.writeFile('/home/user/m.txt', 'data');
  await shell.run('cp m.txt m2.txt');
  eq('cp copies', (await vfs.get('/home/user/m2.txt')).content, 'data');
  await shell.run('mv m2.txt renamed.it');
  eq('mv renames', await vfs.exists('/home/user/renamed.it'), true);
  eq('mv removes source', await vfs.exists('/home/user/m2.txt'), false);
}

// --- find / grep -n / sort / uniq ---
{
  const { shell, prints } = makeShell();
  await vfs.writeFile('/home/user/x.it', 'b\na\nb\n');
  prints.length = 0;
  await shell.run('sort x.it');
  eq('sort lines', prints, ['a', 'b', 'b']);
  prints.length = 0;
  await shell.run('sort x.it | uniq');
  eq('sort | uniq', prints, ['a', 'b']);
  prints.length = 0;
  await shell.run('grep -n b x.it');
  eq('grep -n', prints, ['1:b', '3:b']);
}

// --- errors ---
{
  const { shell, prints } = makeShell();
  prints.length = 0;
  await shell.run('cat nope.it');
  eq('missing file error', prints, ["-sh: cat: nope.it: No such file or directory"]);
  prints.length = 0;
  await shell.run('notacommand');
  eq('unknown command', prints, ['-sh: notacommand: command not found']);
  prints.length = 0;
  await shell.run('cd nowhere');
  eq('cd missing dir', prints, ["-sh: cd: nowhere: No such file or directory"]);
}

// --- persistence across reopen ---
{
  await vfs.writeFile('/home/user/persist.it', 'SAY HI');
  const vfs2 = await VFS.open();
  const n = await vfs2.get('/home/user/persist.it');
  eq('data survives reopen', n && n.content, 'SAY HI');
}

// --- restore the user's project ---
{
  await vfs.reset();
  const hadFiles = snapshot.files && Object.keys(snapshot.files).length > 0;
  if (hadFiles) {
    await vfs.importAll(snapshot);
    if (seededBefore) await vfs.setMeta('seeded', seededBefore);
    // Reset the seed flag so the IDE re-seeds defaults only if it never did.
  }
}

document.getElementById('sum').textContent = `${pass} passed, ${fail} failed`;
document.title = `${fail === 0 ? 'OK' : 'FAIL'} ${pass}/${pass + fail}`;
