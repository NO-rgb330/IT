// terminal.js — the Terminal tool window: an interactive shell over the VFS.

import { ROOT, basename } from '../fs/vfs.js';
import { Shell } from '../shell/shell.js';

export class TerminalPane {
  constructor(root, { vfs, onOpenFile, onRun }) {
    this.root = root;
    this.vfs = vfs;
    this.onOpenFile = onOpenFile;
    this.onRun = onRun;
    this.history = [];
    this.historyIndex = 0;
    this.draft = '';
    this.busy = false;

    this.ctx = {
      vfs,
      cwd: ROOT,
      env: { HOME: ROOT, USER: 'user', SHELL: '/bin/it-sh', TERM: 'xterm-256color', PWD: ROOT },
      history: this.history,
      print: (line) => this.write(line),
      clear: () => this.clear(),
      onUnknownCommand: (tokens) => this.tryOpenFile(tokens),
    };
    this.shell = new Shell(this.ctx);
    this.build();
  }

  build() {
    this.root.innerHTML = '';
    this.root.tabIndex = 0;

    this.out = document.createElement('div');
    this.out.className = 'term__out';
    this.root.append(this.out);

    this.promptRow = document.createElement('div');
    this.promptRow.className = 'term__prompt';

    this.ps1 = document.createElement('span');
    this.ps1.className = 'term__ps1';

    this.input = document.createElement('input');
    this.input.className = 'term__input';
    this.input.spellcheck = false;
    this.input.autocomplete = 'off';
    this.input.setAttribute('autocapitalize', 'off');
    this.input.setAttribute('aria-label', 'Terminal input');

    this.promptRow.append(this.ps1, this.input);
    this.root.append(this.promptRow);

    this.input.addEventListener('keydown', (e) => this.onKey(e));
    this.root.addEventListener('click', (e) => {
      if (e.target === this.root || e.target === this.out) this.input.focus();
    });

    this.renderPrompt();
    this.write('IT shell — type help for commands', 'term__dim');
  }

  renderPrompt() {
    const p = this.ctx.cwd.startsWith(ROOT) ? `~${this.ctx.cwd.slice(ROOT.length)}` : this.ctx.cwd;
    this.ps1.innerHTML = `<span class="user">user</span><span class="sig">@</span><span class="host">it</span><span class="sig">:</span><span class="path">${escapeHtml(p || '~')}</span><span class="sig">$ </span>`;
  }

  write(text, cls = '') {
    const line = document.createElement('div');
    line.className = `term__line ${cls}`.trim();
    line.textContent = text;
    this.out.append(line);
    this.scroll();
  }

  clear() {
    this.out.replaceChildren();
  }

  scroll() {
    this.root.scrollTop = this.root.scrollHeight;
  }

  async onKey(e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (this.busy) return;
      const line = this.input.value;
      this.input.value = '';
      await this.submit(line);
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!this.history.length) return;
      if (this.historyIndex === this.history.length) this.draft = this.input.value;
      this.historyIndex = Math.max(0, this.historyIndex - 1);
      this.input.value = this.history[this.historyIndex] ?? '';
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      this.historyIndex = Math.min(this.history.length, this.historyIndex + 1);
      this.input.value = this.historyIndex === this.history.length
        ? this.draft
        : (this.history[this.historyIndex] ?? '');
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      await this.complete();
      return;
    }
    if (e.ctrlKey && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      this.clear();
      return;
    }
    if (e.ctrlKey && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      this.write(`${this.ps1.textContent}${this.input.value}`, '');
      this.input.value = '';
      return;
    }
  }

  async submit(line) {
    const echo = document.createElement('div');
    echo.className = 'term__line';
    echo.innerHTML = this.ps1.innerHTML + escapeHtml(line);
    this.out.append(echo);

    if (line.trim()) {
      this.history.push(line);
      this.historyIndex = this.history.length;
    }

    this.busy = true;
    try {
      await this.shell.run(line);
    } catch (err) {
      this.write(`shell error: ${err.message}`, 'term__err');
    }
    this.busy = false;
    this.renderPrompt();
    this.scroll();
  }

  async complete() {
    const value = this.input.value;
    const m = /(\S*)$/.exec(value);
    const frag = m ? m[1] : '';
    if (!frag) return;

    if (!frag.includes('/') && value.trim() === frag) {
      // Command completion.
      const names = this.shell.names().filter((n) => n.startsWith(frag));
      if (names.length === 1) { this.setInput(names[0], frag.length + 1); return; }
      if (names.length > 1) this.write(names.join('  '), 'term__dim');
      return;
    }

    // Path completion.
    const dirPart = frag.includes('/') ? frag.slice(0, frag.lastIndexOf('/') + 1) : '';
    const base = frag.slice(dirPart.length);
    const dir = this.shell.resolvePath(dirPart || '.');
    let kids;
    try { kids = await this.vfs.list(dir); } catch { return; }
    const matches = kids.filter((k) => k.name.startsWith(base));
    if (matches.length === 1) {
      const k = matches[0];
      this.setInput(dirPart + k.name + (k.kind === 'dir' ? '/' : ''), frag.length);
    } else if (matches.length > 1) {
      this.write(matches.map((k) => k.name).join('  '), 'term__dim');
    }
  }

  setInput(text, consumed) {
    const rest = this.input.value.slice(consumed);
    this.input.value = text + rest;
    this.input.setSelectionRange(text.length, text.length);
  }

  async tryOpenFile(tokens) {
    // `it program.it` and `run program.it` are the same as typing the path.
    let rest = tokens;
    if (rest.length > 1 && /^(it|run|exec)$/i.test(rest[0])) rest = rest.slice(1);
    else if (rest.length === 1 && /^(it|run|exec)$/i.test(rest[0])) return false;
    const [name] = rest;
    if (!name) return false;
    const p = this.shell.resolvePath(name);
    const node = await this.vfs.get(p);
    if (!node || node.kind !== 'file') return false;

    // An IT program runs (and opens) instead of merely opening.
    if (this.onRun && /\.it$/i.test(p)) {
      const err = await this.onRun(p);
      if (err) this.write(err, 'term__err');
      return true;
    }

    this.onOpenFile?.(p);
    this.write(`opened ${basename(p)}`, 'term__dim');
    return true;
  }

  focus() { this.input.focus(); }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
