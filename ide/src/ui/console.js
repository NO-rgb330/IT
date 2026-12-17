// console.js — the program output pane (PyCharm "Run" window).
// Distinct from the terminal: only IT program output appears here, and this is
// where ASK prompts are answered.

export class ConsolePane {
  constructor(root) {
    this.root = root;
    this.pending = null;
    this.mode = 'idle';
    this.build();
  }

  build() {
    this.root.innerHTML = '';
    this.log = document.createElement('div');
    this.log.className = 'console';
    this.root.append(this.log);

    this.inputRow = document.createElement('div');
    this.inputRow.className = 'console__inputrow';
    this.inputRow.hidden = true;

    const caret = document.createElement('span');
    caret.className = 'console__caret';
    caret.textContent = '>';
    caret.setAttribute('aria-hidden', 'true');

    this.input = document.createElement('input');
    this.input.className = 'console__input';
    this.input.type = 'text';
    this.input.spellcheck = false;
    this.input.setAttribute('aria-label', 'Program input');

    this.inputRow.append(caret, this.input);
    this.log.append(this.inputRow);

    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.submit();
      }
      if (e.key === 'Escape' && this.pending) {
        this.pending.resolve(0);
        this.pending = null;
        this.inputRow.hidden = true;
      }
    });
  }

  ensureRowLast() {
    if (this.log.lastElementChild !== this.inputRow) this.log.append(this.inputRow);
  }

  append(text, cls = '') {
    this.ensureRowLast();
    const line = document.createElement('div');
    line.className = `console__line ${cls}`.trim();
    line.textContent = text;
    this.log.insertBefore(line, this.inputRow);
    this.scrollToEnd();
    return line;
  }

  print(text) { return this.append(text, ''); }

  fault(text) {
    const el = this.append(text, 'console__fault is-new');
    setTimeout(() => el.classList.remove('is-new'), 2000);
  }

  meta(text) { return this.append(text, 'console__meta'); }
  banner(text) { return this.append(text, 'console__banner'); }

  clear() {
    this.log.querySelectorAll('.console__line').forEach((n) => n.remove());
  }

  scrollToEnd() {
    this.log.scrollTop = this.log.scrollHeight;
  }

  /** Resolve with the number the user typed. Pending ASK is cancellable. */
  ask(prompt) {
    this.setMode('awaiting');
    this.input.value = '';
    this.inputRow.hidden = false;
    this.ensureRowLast();
    this.input.focus();
    this.scrollToEnd();
    return new Promise((resolve) => {
      this.pending = { resolve };
    });
  }

  submit() {
    if (!this.pending) return;
    const raw = this.input.value;
    const { resolve } = this.pending;
    this.pending = null;
    this.input.value = '';
    this.inputRow.hidden = true;

    this.ensureRowLast();
    const echo = document.createElement('div');
    echo.className = 'console__line console__echo';
    echo.textContent = raw;
    this.log.insertBefore(echo, this.inputRow);

    resolve(parseInt(raw, 10));
  }

  /** Wait for any key. Resolves with an ASCII code (§4.44). */
  askKey() {
    this.setMode('awaiting');
    this.append('', 'console__meta');
    return new Promise((resolve) => {
      const onKey = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        window.removeEventListener('keydown', onKey, true);
        this.setMode('idle');
        resolve(ev.key === 'Enter' ? 13 : (ev.key.length === 1 ? ev.key.charCodeAt(0) : 0));
      };
      window.addEventListener('keydown', onKey, true);
      const cancel = () => window.removeEventListener('keydown', onKey, true);
      this.pending = { resolve: (v) => { cancel(); resolve(v ?? 0); } };
    });
  }

  setMode(mode) {
    this.mode = mode;
    document.dispatchEvent(new CustomEvent('console-mode', { detail: mode }));
  }

  /** Abort a blocking ASK when a run is stopped. */
  cancelPending() {
    if (this.pending) {
      this.pending.resolve(0);
      this.pending = null;
    }
    this.inputRow.hidden = true;
    this.input.value = '';
    this.setMode('idle');
  }
}
