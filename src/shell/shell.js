// shell.js — parse and run a Linux-style command line against the VFS.
// Supports quoting, pipes, redirection, &&, || and ; so the terminal feels
// like a shell rather than a command matcher.

import { ROOT, basename, dirname, extname, joinPath, normalize } from '../fs/vfs.js';

export class ShellError extends Error {}

/**
 * When a path is missing, search just below the cwd and point at the match.
 * This project keeps its files in ~/it, so `cat it-lang.txt` from ~ needs a
 * nudge towards `cat it/it-lang.txt` rather than a bare "no such file".
 */
async function nearbyHint(ctx, token) {
  if (!token || token.startsWith('/') || token.startsWith('~')) return '';
  const name = basename(token);
  if (!name) return '';
  let entries;
  try { entries = await ctx.vfs.list(ctx.cwd); } catch { return ''; }
  const hits = [];
  for (const e of entries) {
    if (e.kind !== 'dir') continue;
    const childPath = joinPath(ctx.cwd, e.name);
    let kids;
    try { kids = await ctx.vfs.list(childPath); } catch { continue; }
    if (kids.some((k) => k.name === name)) hits.push(`${e.name}/${token}`);
  }
  if (!hits.length) return '';
  return `\n  hint: try '${hits[0]}'`;
}

/** Split a command line into pipelines and operators. */
export function parseCommandLine(line) {
  const segments = [];
  let buf = '';
  let quote = null;
  let i = 0;

  const pushSegment = (op) => {
    const text = buf.trim();
    if (text) segments.push({ kind: 'cmd', text });
    if (op) segments.push({ kind: 'op', op });
    buf = '';
  };

  while (i < line.length) {
    const ch = line[i];

    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < line.length) { buf += line[i + 1]; i += 2; continue; }
      if (ch === quote) { quote = null; i++; continue; }
      buf += ch; i++; continue;
    }

    if (ch === "'" || ch === '"') { quote = ch; buf += ch; i++; continue; }
    if (ch === '\\' && i + 1 < line.length) { buf += line[i + 1]; i += 2; continue; }

    if (ch === '|' && line[i + 1] === '|') { pushSegment('||'); i += 2; continue; }
    if (ch === '&' && line[i + 1] === '&') { pushSegment('&&'); i += 2; continue; }
    if (ch === '|') { pushSegment('|'); i++; continue; }
    if (ch === ';') { pushSegment(';'); i++; continue; }

    buf += ch; i++;
  }
  pushSegment(null);
  return segments;
}

/** Tokenize one command, honouring quotes and the > >> redirects. */
export function tokenizeCommand(text) {
  const tokens = [];
  let buf = '';
  let has = false;
  let quote = null;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) { quote = null; continue; }
      buf += ch; has = true; continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; has = true; continue; }
    if (/\s/.test(ch)) {
      if (has) { tokens.push(buf); buf = ''; has = false; }
      continue;
    }
    if (ch === '>' && text[i + 1] === '>') {
      if (has) { tokens.push(buf); buf = ''; has = false; }
      tokens.push('>>'); i++; continue;
    }
    if (ch === '>') {
      if (has) { tokens.push(buf); buf = ''; has = false; }
      tokens.push('>'); continue;
    }
    buf += ch; has = true;
  }
  if (has) tokens.push(buf);
  return tokens;
}

/**
 * The shell itself. `ctx` provides:
 *   vfs, cwd (getter/setter), env, print(line), clear(), history
 */
export class Shell {
  constructor(ctx) {
    this.ctx = ctx;
    this.commands = new Map();
    this.aliases = new Map();
    this.registerBuiltins();
  }

  register(name, fn, help) {
    this.commands.set(name, { fn, help });
  }

  has(name) { return this.commands.has(name); }

  names() { return [...this.commands.keys()].sort(); }

  resolvePath(arg, cwd = this.ctx.cwd) {
    let p = arg;
    if (p === '~' || p.startsWith('~/')) p = ROOT + p.slice(1);
    else if (!p.startsWith('/')) p = `${cwd}/${p}`;
    return normalize(p);
  }

  expandGlob(arg, cwd) {
    if (!/[*?]/.test(arg)) return null;
    const dir = this.resolvePath(dirname(arg), cwd);
    const pat = basename(arg).replace(/\./g, '\\.').replace(/\*/g, '.*').replace(/\?/g, '.');
    const rx = new RegExp(`^${pat}$`);
    return this.ctx.vfs.list(dir)
      .then((kids) => kids.filter((k) => rx.test(k.name)).map((k) => joinPath(dir, k.name)));
  }

  async run(line) {
    const trimmed = line.trim();
    if (!trimmed) return 0;

    const segments = parseCommandLine(trimmed);
    let stdin = '';
    let status = 0;
    let skipNext = false;
    let hasRedirect = false;
    let redirectPath = null;

    for (let s = 0; s < segments.length; s++) {
      const seg = segments[s];
      if (seg.kind === 'op') {
        hasRedirect = false;
        const op = seg.op;
        if (op === '&&' && status !== 0) skipNext = true;
        if (op === '||' && status === 0) skipNext = true;
        continue;
      }
      if (skipNext) { skipNext = false; continue; }

      const tokens = tokenizeCommand(seg.text);
      if (!tokens.length) continue;

      // Redirection: pull `> FILE` / `>> FILE` out of the argument list.
      let redirect = null;
      for (let i = 0; i < tokens.length - 1; i++) {
        if (tokens[i] === '>' || tokens[i] === '>>') {
          redirect = { append: tokens[i] === '>>', target: tokens[i + 1] };
          tokens.splice(i, 2);
          break;
        }
      }

      const out = [];
      try {
        status = await this.exec(tokens, stdin, out);
      } catch (e) {
        if (e instanceof ShellError) { out.push(`-sh: ${e.message}`); status = 1; }
        else throw e;
      }

      const text = out.join('\n');
      const next = segments[s + 1];

      if (next && next.kind === 'op' && next.op === '|') {
        // This stage feeds the next one through stdin.
        stdin = text;
        s++; // consume the pipe operator
        continue;
      }

      if (redirect) {
        const p = this.resolvePath(redirect.target);
        const prev = redirect.append ? ((await this.ctx.vfs.get(p))?.content ?? '') : '';
        const sep = redirect.append && prev && !prev.endsWith('\n') ? '\n' : '';
        await this.ctx.vfs.writeFile(p, prev + sep + text);
      } else if (text) {
        for (const ln of text.split('\n')) this.ctx.print(ln);
      }
      stdin = '';
    }
    return status;
  }

  async exec(tokens, stdin, out) {
    const [name, ...args] = tokens;
    let cmd = this.commands.get(name);
    if (!cmd && this.aliases.has(name)) {
      const expanded = tokenizeCommand(this.aliases.get(name));
      return this.exec([...expanded, ...args], stdin, out);
    }
    if (!cmd) {
      if (this.ctx.onUnknownCommand) {
        const handled = await this.ctx.onUnknownCommand(tokens, { stdin, out });
        if (handled) return 0;
      }
      throw new ShellError(`${name}: command not found`);
    }
    return cmd.fn({ args, tokens, stdin, out, shell: this, ctx: this.ctx });
  }

  // --- built-in commands ---------------------------------------------------

  registerBuiltins() {
    const S = this;
    const ctx = this.ctx;

    const needPath = (args) => {
      if (!args.length) throw new ShellError('missing operand');
    };

    /**
     * `n`, `m` and `e` only take a value for the commands that expect one
     * (head/tail). For grep, `-n` means "print line numbers" and must not eat
     * the filename that follows it.
     */
    const parseFlags = (args, { valueOpts = [] } = {}) => {
      const takesValue = new Set(valueOpts);
      const flags = new Set();
      const rest = [];
      for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a.startsWith('--')) { flags.add(a); continue; }
        // `-N` is the classic shorthand for `-n N` on head/tail.
        if (/^-\d+$/.test(a)) { flags.add(`n=${a.slice(1)}`); continue; }
        if (a.startsWith('-') && a.length > 1) {
          const body = a.slice(1);
          const last = body[body.length - 1];
          if (takesValue.has(last) && body.length === 1 && args[i + 1] !== undefined) {
            flags.add(`${last}=${args[i + 1]}`);
            i++;
          } else {
            for (const ch of body) flags.add(ch);
          }
          continue;
        }
        rest.push(a);
      }
      return { flags, rest };
    };

    const fmtSize = (n, human) => {
      if (!human) return String(n);
      if (n < 1024) return `${n}`;
      if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)}K`;
      return `${(n / 1048576).toFixed(1)}M`;
    };

    const fmtTime = (ms) => {
      const d = new Date(ms);
      const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()];
      const day = String(d.getDate()).padStart(2, ' ');
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');
      return `${mon} ${day} ${hh}:${mm}`;
    };

    const readFileText = async (p) => {
      const node = await ctx.vfs.get(p);
      if (!node) throw new ShellError(`No such file or directory: ${p}`);
      if (node.kind === 'dir') throw new ShellError(`Is a directory: ${p}`);
      return node.content;
    };

    // --- navigation ---
    S.register('cd', async ({ args }) => {
      const t = args[0] || ROOT;
      const p = t === '-' ? (ctx.env.OLDPWD || ROOT) : S.resolvePath(t);
      if (!(await ctx.vfs.isDir(p))) throw new ShellError(`cd: ${t}: No such file or directory`);
      ctx.env.OLDPWD = ctx.cwd;
      ctx.cwd = p;
      return 0;
    }, 'change directory');

    S.register('pwd', async ({ out }) => { out.push(ctx.cwd); return 0; }, 'print working directory');

    S.register('ls', async ({ args, out }) => {
      const { flags, rest } = parseFlags(args);
      const targets = rest.length ? rest : ['.'];
      const many = targets.length > 1 || flags.has('R');
      const sortByTime = flags.has('t');
      const sortBySize = flags.has('S');
      const reverse = flags.has('r');

      const render = (kids, prefix) => {
        let list = kids.filter((k) => flags.has('a') || flags.has('A') || !k.name.startsWith('.'));
        if (flags.has('t')) list.sort((a, b) => b.mtime - a.mtime);
        else if (flags.has('S')) list.sort((a, b) => b.size - a.size);
        else list.sort((a, b) => a.name.localeCompare(b.name));
        if (reverse) list.reverse();

        if (flags.has('l')) {
          for (const k of list) {
            const links = k.kind === 'dir' ? 2 : 1;
            const size = fmtSize(k.kind === 'dir' ? 4096 : k.size, flags.has('h'));
            out.push(`${k.mode} ${links} user user ${size.padStart(6)} ${fmtTime(k.mtime)} ${k.name}`);
          }
          return;
        }
        if (many) out.push(`${prefix}:`);
        if (flags.has('1') || many || true) {
          for (const k of list) {
            const mark = flags.has('F') ? (k.kind === 'dir' ? '/' : '') : '';
            out.push(k.name + mark);
          }
        }
      };

      for (const t of targets) {
        const p = S.resolvePath(t);
        const node = await ctx.vfs.get(p);
        if (!node) throw new ShellError(`cannot access '${t}': No such file or directory`);
        if (node.kind === 'file') { out.push(t); continue; }
        render(await ctx.vfs.list(p), t);
      }
      return 0;
    }, 'list directory contents');

    S.register('tree', async ({ args, out }) => {
      const root = S.resolvePath(args[0] || '.');
      const node = await ctx.vfs.get(root);
      if (!node) throw new ShellError(`tree: ${args[0]}: No such file or directory`);
      out.push(root);
      let dirs = 0; let files = 0;
      const walk = async (dir, prefix) => {
        const kids = (await ctx.vfs.list(dir)).sort((a, b) => a.name.localeCompare(b.name));
        kids.forEach((k, i) => {
          const last = i === kids.length - 1;
          out.push(`${prefix}${last ? '└── ' : '├── '}${k.name}`);
          if (k.kind === 'dir') { dirs++; walk(k.path, prefix + (last ? '    ' : '│   ')); }
          else files++;
        });
      };
      await walk(root, '');
      out.push('');
      out.push(`${dirs} directories, ${files} files`);
      return 0;
    }, 'list contents in a tree');

    // --- files ---
    S.register('mkdir', async ({ args }) => {
      const { flags, rest } = parseFlags(args);
      if (!rest.length) throw new ShellError('mkdir: missing operand');
      for (const t of rest) await ctx.vfs.mkdir(S.resolvePath(t), flags.has('p'));
      return 0;
    }, 'make directories');

    S.register('touch', async ({ args }) => {
      if (!args.length) throw new ShellError('touch: missing operand');
      for (const t of args) {
        const p = S.resolvePath(t);
        if (await ctx.vfs.exists(p)) await ctx.vfs.writeFile(p, (await ctx.vfs.get(p)).content);
        else await ctx.vfs.writeFile(p, '');
      }
      return 0;
    }, 'create empty files');

    S.register('rm', async ({ args, tokens }) => {
      const { flags, rest } = parseFlags(args);
      if (!rest.length) throw new ShellError('rm: missing operand');
      for (const t of rest) {
        const p = S.resolvePath(t);
        if (p === ROOT) throw new ShellError('rm: refusing to remove home');
        await ctx.vfs.remove(p, flags.has('r') || flags.has('R') || flags.has('-recursive'));
      }
      return 0;
    }, 'remove files or directories');

    S.register('rmdir', async ({ args }) => {
      if (!args.length) throw new ShellError('rmdir: missing operand');
      for (const t of args) {
        const p = S.resolvePath(t);
        const kids = await ctx.vfs.list(p);
        if (kids.length) throw new ShellError(`rmdir: failed to remove '${t}': Directory not empty`);
        await ctx.vfs.remove(p);
      }
      return 0;
    }, 'remove empty directories');

    S.register('cp', async ({ args }) => {
      const { flags, rest } = parseFlags(args);
      if (rest.length < 2) throw new ShellError('cp: missing destination');
      const src = S.resolvePath(rest[0]);
      const dstRaw = rest[1];
      const dstNode = await ctx.vfs.get(S.resolvePath(dstRaw));
      const dst = dstNode && dstNode.kind === 'dir'
        ? joinPath(S.resolvePath(dstRaw), basename(src))
        : S.resolvePath(dstRaw);

      const node = await ctx.vfs.get(src);
      if (!node) throw new ShellError(`cp: cannot stat '${rest[0]}': No such file or directory`);
      const copy = async (from, to) => {
        const n = await ctx.vfs.get(from);
        if (n.kind === 'dir') {
          await ctx.vfs.mkdir(to, true);
          for (const k of await ctx.vfs.list(from)) await copy(k.path, joinPath(to, k.name));
        } else {
          await ctx.vfs.writeFile(to, n.content);
        }
      };
      await copy(src, dst);
      return 0;
    }, 'copy files and directories');

    S.register('mv', async ({ args }) => {
      if (args.length < 2) throw new ShellError('mv: missing destination');
      const src = S.resolvePath(args[0]);
      const dstNode = await ctx.vfs.get(S.resolvePath(args[1]));
      const dst = dstNode && dstNode.kind === 'dir'
        ? joinPath(S.resolvePath(args[1]), basename(src))
        : S.resolvePath(args[1]);
      await ctx.vfs.rename(src, dst);
      return 0;
    }, 'move or rename');

    S.register('cat', async ({ args, stdin, out }) => {
      if (!args.length) { if (stdin) out.push(...stdin.replace(/\n$/, '').split('\n')); return 0; }
      for (const t of args) {
        const p = S.resolvePath(t);
        if (p === ctx.cwd) throw new ShellError(`cat: ${t}: Is a directory`);
        const node = await ctx.vfs.get(p);
        if (!node) throw new ShellError(`cat: ${t}: No such file or directory${await nearbyHint(ctx, t)}`);
        if (node.kind === 'dir') throw new ShellError(`cat: ${t}: Is a directory`);
        for (const ln of node.content.replace(/\n$/, '').split('\n')) out.push(ln);
      }
      return 0;
    }, 'print file contents');

    // Shared line-count parsing for head/tail: `-n N`, `-N`, or --lines=N.
    const lineCount = (args, flags) => {
      const m = /^n=(\d+)$/.exec([...flags].find((f) => f.startsWith('n=')) || '');
      return m ? Number(m[1]) : 10;
    };

    // head/tail read a file when one is named, otherwise they consume the pipe.
    const sourceText = async (rest, stdin) => {
      if (rest.length) return readFileText(S.resolvePath(rest[0]));
      if (stdin) return stdin;
      throw new ShellError(`missing operand`);
    };

    S.register('head', async ({ args, out, stdin }) => {
      const { flags, rest } = parseFlags(args, { valueOpts: ['n'] });
      const n = lineCount(args, flags);
      const text = await sourceText(rest, stdin);
      out.push(...text.replace(/\n$/, '').split('\n').slice(0, n));
      return 0;
    }, 'print first lines');

    S.register('tail', async ({ args, out, stdin }) => {
      const { flags, rest } = parseFlags(args, { valueOpts: ['n'] });
      const n = lineCount(args, flags);
      const text = await sourceText(rest, stdin);
      const lines = text.replace(/\n$/, '').split('\n');
      out.push(...lines.slice(Math.max(0, lines.length - n)));
      return 0;
    }, 'print last lines');

    S.register('wc', async ({ args, out, stdin }) => {
      const { flags, rest } = parseFlags(args);
      let text;
      let label = '';
      if (rest.length) { text = await readFileText(S.resolvePath(rest[0])); label = rest[0]; }
      else text = stdin;
      const lines = text === '' ? 0 : text.replace(/\n$/, '').split('\n').length;
      const words = text.trim() ? text.trim().split(/\s+/).length : 0;
      const bytes = new TextEncoder().encode(text).length;
      const parts = [];
      if (flags.has('l')) parts.push(lines);
      if (flags.has('w')) parts.push(words);
      if (flags.has('c')) parts.push(bytes);
      if (!parts.length) parts.push(lines, words, bytes);
      out.push([...parts.map(String), label].filter(Boolean).join(' '));
      return 0;
    }, 'count lines, words and bytes');

    // --- search & text ---
    S.register('grep', async ({ args, out, stdin }) => {
      const { flags, rest } = parseFlags(args);
      if (!rest.length) throw new ShellError('grep: missing pattern');
      const pattern = rest[0];
      const files = rest.slice(1);
      let rx;
      try { rx = new RegExp(pattern, flags.has('i') ? 'i' : ''); } catch { throw new ShellError(`grep: invalid pattern: ${pattern}`); }

      const emit = (text, label) => {
        const lines = text.replace(/\n$/, '').split('\n');
        const showName = files.length > 1;
        lines.forEach((ln, i) => {
          const match = rx.test(ln);
          if (match !== flags.has('v')) {
            const parts = [];
            if (showName && label) parts.push(label);
            if (flags.has('n')) parts.push(String(i + 1));
            parts.push(ln);
            out.push(parts.join(':'));
          }
        });
      };
      if (!files.length) { emit(stdin, ''); return 0; }
      for (const f of files) emit(await readFileText(S.resolvePath(f)), f);
      return 0;
    }, 'search text');

    S.register('find', async ({ args, out }) => {
      const start = args.find((a) => !a.startsWith('-')) || '.';
      const nameIdx = args.indexOf('-name');
      const pat = nameIdx >= 0 ? args[nameIdx + 1] : '*';
      const rx = new RegExp('^' + pat.replace(/\./g, '\\.').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
      const base = S.resolvePath(start);
      const walk = async (dir) => {
        for (const k of (await ctx.vfs.list(dir)).sort((a, b) => a.name.localeCompare(b.name))) {
          if (rx.test(k.name)) out.push(k.path);
          if (k.kind === 'dir') await walk(k.path);
        }
      };
      await walk(base);
      return 0;
    }, 'search for files');

    S.register('sort', async ({ args, out, stdin }) => {
      const { flags, rest } = parseFlags(args);
      let text = stdin;
      if (rest.length) text = await readFileText(S.resolvePath(rest[0]));
      let lines = text.replace(/\n$/, '').split('\n').filter((l) => l !== '');
      lines.sort((a, b) => a.localeCompare(b));
      if (flags.has('r')) lines.reverse();
      if (flags.has('u')) lines = [...new Set(lines)];
      out.push(...lines);
      return 0;
    }, 'sort lines');

    S.register('uniq', async ({ args, out, stdin }) => {
      let text = stdin;
      const files = args.filter((a) => !a.startsWith('-'));
      if (files.length) text = await readFileText(S.resolvePath(files[0]));
      const lines = text.replace(/\n$/, '').split('\n');
      let prev = null;
      for (const ln of lines) { if (ln !== prev) out.push(ln); prev = ln; }
      return 0;
    }, 'filter adjacent duplicate lines');

    S.register('diff', async ({ args, out }) => {
      if (args.length < 2) throw new ShellError('diff: two files required');
      const a = (await readFileText(S.resolvePath(args[0]))).replace(/\n$/, '').split('\n');
      const b = (await readFileText(S.resolvePath(args[1]))).replace(/\n$/, '').split('\n');
      let differs = false;
      const max = Math.max(a.length, b.length);
      for (let i = 0; i < max; i++) {
        if (a[i] !== b[i]) {
          differs = true;
          out.push(`${i + 1}c${i + 1}`);
          out.push(`< ${a[i] ?? ''}`);
          out.push('---');
          out.push(`> ${b[i] ?? ''}`);
        }
      }
      return differs ? 1 : 0;
    }, 'compare files');

    // --- info ---
    S.register('stat', async ({ args, out }) => {
      if (!args.length) throw new ShellError('stat: missing operand');
      const p = S.resolvePath(args[0]);
      const n = await ctx.vfs.get(p);
      if (!n) throw new ShellError(`stat: cannot stat '${args[0]}': No such file or directory`);
      out.push(`  File: ${n.path}`);
      out.push(`  Type: ${n.kind === 'dir' ? 'directory' : 'regular file'}`);
      out.push(`  Size: ${n.size}\tBlocks: ${Math.ceil(n.size / 512)}\tIO Block: 4096`);
      out.push(`Access: (${n.mode})  Uid: (1000/user)   Gid: (1000/user)`);
      out.push(`Modify: ${new Date(n.mtime).toISOString()}`);
      out.push(`Change: ${new Date(n.ctime).toISOString()}`);
      return 0;
    }, 'display file status');

    S.register('file', async ({ args, out }) => {
      if (!args.length) throw new ShellError('file: missing operand');
      for (const a of args) {
        const n = await ctx.vfs.get(S.resolvePath(a));
        if (!n) { out.push(`${a}: cannot open`); continue; }
        if (n.kind === 'dir') { out.push(`${a}: directory`); continue; }
        const c = n.content;
        if (!c.trim()) out.push(`${a}: empty`);
        else if (/^\s*(SET|SAY|IF|LOOP|WIN)\b/m.test(c)) out.push(`${a}: IT source text`);
        else out.push(`${a}: ASCII text`);
      }
      return 0;
    }, 'identify file type');

    S.register('du', async ({ args, out }) => {
      const p = S.resolvePath(args[0] || '.');
      const total = async (dir) => {
        let sum = 0;
        for (const k of await ctx.vfs.list(dir)) {
          sum += k.kind === 'dir' ? await total(k.path) : Math.ceil(k.size / 1024);
        }
        return sum;
      };
      out.push(`${await total(p)}\t${args[0] || '.'}`);
      return 0;
    }, 'estimate disk usage');

    // --- output ---
    S.register('echo', async ({ args, out }) => {
      let noNewline = false;
      const words = [];
      for (const a of args) { if (a === '-n') noNewline = true; else words.push(a); }
      out.push(words.join(' '));
      return 0;
    }, 'print text');

    S.register('printf', async ({ args, out }) => {
      const fmt = (args[0] || '').replace(/\\n/g, '\n').replace(/\\t/g, '\t');
      let i = 1;
      out.push(fmt.replace(/%[sd]/g, () => args[i++] ?? ''));
      return 0;
    }, 'formatted print');

    // --- text utilities ---
    S.register('sed', async ({ args, out, stdin }) => {
      const { flags, rest } = parseFlags(args);
      if (!rest.length) throw new ShellError('sed: missing script');
      const script = rest[0];
      const text = await sourceText(rest.slice(1), stdin);
      const lines = text.replace(/\n$/, '').split('\n');
      // Supported: s/a/b/flags, Nd, Np, and plain `p`.
      const sub = /^s(.)(.*?)\1(.*?)\1([gi]*)$/.exec(script);
      if (sub) {
        const [, , pat, rep, f] = sub;
        const gflags = f.includes('g') ? 'gi' : (f.includes('i') ? 'i' : '');
        const rx = new RegExp(pat, gflags);
        for (const l of lines) {
          const n = l.replace(rx, rep.replace(/&/g, '$&'));
          if (n !== l || f.includes('p')) out.push(n);
        }
        return 0;
      }
      const del = /^(\d+)d$/.exec(script);
      if (del) {
        const n = Number(del[1]);
        lines.forEach((l, i) => { if (i + 1 !== n) out.push(l); });
        return 0;
      }
      const pr = /^(\d+)p$/.exec(script);
      if (pr) {
        const n = Number(pr[1]);
        lines.forEach((l, i) => { if (i + 1 === n) out.push(l); });
        return 0;
      }
      if (script === 'p') { out.push(...lines); return 0; }
      throw new ShellError(`sed: unsupported script: ${script}`);
    }, 'stream editor (s///, Nd, Np)');

    S.register('tr', async ({ args, out, stdin }) => {
      const { flags, rest } = parseFlags(args);
      if (!rest.length) throw new ShellError('tr: missing operand');
      const text = stdin;
      if (!text) throw new ShellError('tr: reads from stdin only');
      const expand = (s) => s.replace(/\\n/g, '\n').replace(/\\t/g, '\t');
      const from = expand(rest[0]);
      const to = expand(rest[1] ?? '');
      if (flags.has('d')) {
        const set = new Set(from);
        out.push([...text].filter((c) => !set.has(c)).join(''));
        return 0;
      }
      if (!to) throw new ShellError('tr: missing second operand');
      const map = new Map();
      for (let i = 0; i < from.length; i++) map.set(from[i], to[Math.min(i, to.length - 1)] ?? '');
      out.push([...text].map((c) => map.get(c) ?? c).join(''));
      return 0;
    }, 'translate characters (stdin only)');

    S.register('cut', async ({ args, out, stdin }) => {
      // cut accepts both `-d: -f2` and the attached `-d: -f2`, so read the raw
      // tokens instead of going through parseFlags.
      let delim = '\t';
      let fieldsArg = null;
      let charsArg = null;
      const rest = [];
      for (let i = 0; i < args.length; i++) {
        const a = args[i];
        const take = () => (a.length > 2 ? a.slice(2) : args[++i]);
        if (a === '-d' || a.startsWith('-d')) delim = take() ?? '\t';
        else if (a === '-f' || a.startsWith('-f')) fieldsArg = take();
        else if (a === '-c' || a.startsWith('-c')) charsArg = take();
        else if (a.startsWith('-')) continue;
        else rest.push(a);
      }
      const text = await sourceText(rest, stdin);
      const lines = text.replace(/\n$/, '').split('\n');

      if (charsArg) {
        for (const l of lines) {
          out.push(charsArg.split(',').map((f) => {
            const [a, b] = f.split('-').map(Number);
            return l.slice(a - 1, b || a);
          }).join(''));
        }
        return 0;
      }
      if (!fieldsArg) throw new ShellError('cut: specify -f N or -c N');
      const fields = fieldsArg.split(',').map((f) => {
        const [a, b] = f.split('-').map(Number);
        return b ? [a, b] : [a, a];
      });
      for (const l of lines) {
        const parts = l.split(delim);
        const picked = [];
        for (const [a, b] of fields) for (let i = a; i <= b; i++) if (parts[i - 1] !== undefined) picked.push(parts[i - 1]);
        out.push(picked.join(delim));
      }
      return 0;
    }, 'select fields or characters');

    S.register('nl', async ({ args, out, stdin }) => {
      const text = await sourceText(args, stdin);
      text.replace(/\n$/, '').split('\n').forEach((l, i) => out.push(`${String(i + 1).padStart(6)}\t${l}`));
      return 0;
    }, 'number lines');

    S.register('tee', async ({ args, out, stdin }) => {
      if (!args.length) throw new ShellError('tee: missing operand');
      for (const name of args) await ctx.vfs.writeFile(S.resolvePath(name), stdin);
      out.push(stdin);
      return 0;
    }, 'copy stdin to files and stdout');

    S.register('xargs', async ({ args, out, stdin }) => {
      if (!args.length) throw new ShellError('xargs: missing command');
      const items = stdin.split(/\s+/).filter(Boolean);
      if (!items.length) return 0;
      const sub = [];
      await S.exec([...args, ...items], '', sub);
      out.push(...sub);
      return 0;
    }, 'build a command line from stdin');

    S.register('ln', async ({ args }) => {
      const { flags, rest } = parseFlags(args);
      if (rest.length < 2) throw new ShellError('ln: missing operand');
      const [target, link] = rest;
      const node = await ctx.vfs.get(S.resolvePath(target));
      if (!node || node.kind !== 'file') throw new ShellError(`ln: ${target}: no such file`);
      const dest = S.resolvePath(link);
      if (flags.has('s')) {
        // The VFS has no symlinks, so a "link" is a copy with the target recorded.
        await ctx.vfs.writeFile(dest, node.content ?? '');
      } else {
        await ctx.vfs.writeFile(dest, node.content ?? '');
      }
      return 0;
    }, 'copy a file to a new name (hard link semantics)');

    S.register('base64', async ({ args, out, stdin }) => {
      const { flags, rest } = parseFlags(args);
      const text = await sourceText(rest, stdin);
      if (flags.has('d')) {
        const bin = atob(text.replace(/\s+/g, ''));
        out.push(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
      } else {
        const bytes = new TextEncoder().encode(text);
        let bin = '';
        for (const b of bytes) bin += String.fromCharCode(b);
        out.push(btoa(bin));
      }
      return 0;
    }, 'base64 encode/decode (-d)');

    S.register('clear', async () => { ctx.clear(); return 0; }, 'clear the terminal');
    S.register('history', async ({ out }) => {
      ctx.history.forEach((h, i) => out.push(`${String(i + 1).padStart(4)}  ${h}`));
      return 0;
    }, 'show command history');
    S.register('which', async ({ args, out }) => {
      for (const a of args) out.push(S.has(a) ? `/bin/${a}` : `${a}: not found`);
      return 0;
    }, 'locate a command');

    S.register('true', async () => 0, 'do nothing, succeed');
    S.register('false', async () => 1, 'do nothing, fail');

    S.register('export', async ({ args, out }) => {
      const [kv] = args;
      if (!kv) { for (const [k, v] of Object.entries(ctx.env)) out.push(`export ${k}=${v}`); return 0; }
      const [k, ...v] = kv.split('=');
      ctx.env[k] = v.join('=');
      return 0;
    }, 'set an environment variable');

    S.register('env', async ({ out }) => {
      for (const [k, v] of Object.entries(ctx.env)) out.push(`${k}=${v}`);
      return 0;
    }, 'show environment');

    S.register('help', async ({ out, args }) => {
      if (args[0]) {
        const cmd = S.commands.get(args[0]);
        if (!cmd) { out.push(`help: no such command: ${args[0]}`); return 1; }
        out.push(`${args[0]} — ${cmd.help}`);
        return 0;
      }
      out.push('Available commands:');
      for (const n of S.names()) {
        out.push(`  ${n.padEnd(10)} ${S.commands.get(n).help}`);
      }
      if (ctx.onRun) out.push('\n  <file>.it   run an IT program (e.g. it program1.it)');
      return 0;
    }, 'list commands');
  }
}

// Keep these exported for the UI and tests.
export { ROOT, basename, dirname, extname, joinPath, normalize };
