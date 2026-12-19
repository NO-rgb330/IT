// findbar.js — Ctrl+F / Ctrl+H search bar for the code editor.
//
// Searches the buffer the editor is showing, not the file on disk, so it sees
// unsaved edits. Replacements go through the textarea's own editing commands so
// they stay on the native undo stack (one step per replace, one for "All").

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export class FindBar {
  constructor(editor, host) {
    this.editor = editor;
    this.host = host;
    this.matches = [];
    this.index = -1;
    this.caseSensitive = false;
    this.build();
  }

  build() {
    const el = document.createElement('div');
    el.className = 'findbar';
    el.hidden = true;
    el.innerHTML = `
      <div class="findbar__row">
        <input class="findbar__input" type="text" placeholder="Find" aria-label="Find" spellcheck="false">
        <span class="findbar__count" aria-live="polite">0/0</span>
        <button class="findbar__btn" data-act="prev" title="Previous match (Shift+Enter)" aria-label="Previous match">↑</button>
        <button class="findbar__btn" data-act="next" title="Next match (Enter)" aria-label="Next match">↓</button>
        <button class="findbar__btn" data-act="case" title="Match case" aria-pressed="false">Aa</button>
        <button class="findbar__btn" data-act="toggle-replace" title="Show replace" aria-pressed="false">⇄</button>
        <button class="findbar__btn findbar__btn--close" data-act="close" title="Close (Esc)" aria-label="Close">✕</button>
      </div>
      <div class="findbar__row findbar__row--replace" hidden>
        <input class="findbar__input findbar__replace" type="text" placeholder="Replace with" aria-label="Replace with" spellcheck="false">
        <button class="findbar__btn findbar__btn--text" data-act="replace">Replace</button>
        <button class="findbar__btn findbar__btn--text" data-act="replace-all">Replace all</button>
      </div>`;

    this.el = el;
    this.input = el.querySelector('.findbar__input');
    this.replaceInput = el.querySelector('.findbar__replace');
    this.count = el.querySelector('.findbar__count');
    this.replaceRow = el.querySelector('.findbar__row--replace');

    el.addEventListener('mousedown', (e) => e.stopPropagation());
    el.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      this.run(btn.dataset.act, btn);
    });

    this.input.addEventListener('input', () => this.scan({ fromCaret: true }));
    this.replaceInput.addEventListener('input', () => {});

    // Arrow keys move between matches without leaving the field.
    this.input.addEventListener('keydown', (e) => this.onKey(e));
    this.replaceInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); this.close(); }
      if (e.key === 'Enter') {
        e.preventDefault();
        this.run(e.shiftKey ? 'replace' : 'replace');
      }
    });

    this.host.append(el);
  }

  onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); this.close(); return; }
    if (e.key === 'Enter') {
      e.preventDefault();
      this.step(e.shiftKey ? -1 : 1);
      return;
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); this.step(1); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); this.step(-1); }
  }

  run(act, btn) {
    switch (act) {
      case 'next': this.step(1); break;
      case 'prev': this.step(-1); break;
      case 'close': this.close(); break;
      case 'case': {
        this.caseSensitive = !this.caseSensitive;
        btn.setAttribute('aria-pressed', String(this.caseSensitive));
        btn.classList.toggle('is-on', this.caseSensitive);
        this.scan();
        break;
      }
      case 'toggle-replace': {
        const show = this.replaceRow.hidden;
        this.replaceRow.hidden = !show;
        btn.setAttribute('aria-pressed', String(show));
        btn.classList.toggle('is-on', show);
        if (show) this.replaceInput.focus();
        break;
      }
      case 'replace': this.replaceOne(); break;
      case 'replace-all': this.replaceAll(); break;
      default: break;
    }
  }

  open({ replace = false } = {}) {
    this.el.hidden = false;
    if (replace) {
      this.replaceRow.hidden = false;
      this.el.querySelector('[data-act="toggle-replace"]').classList.add('is-on');
    }
    // Seed the query with the current selection, but only if it is a single line.
    const ta = this.editor.textarea;
    const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    if (sel && !sel.includes('\n') && sel.length < 120) this.input.value = sel;
    this.input.focus();
    this.input.select();
    this.scan({ fromCaret: true });
  }

  close() {
    this.el.hidden = true;
    this.matches = [];
    this.index = -1;
    this.editor.focus();
  }

  /** Recompute matches; optionally start from the caret so Find continues here. */
  scan({ fromCaret = false } = {}) {
    const text = this.editor.getValue();
    const q = this.input.value;
    this.matches = [];
    if (q) {
      const hay = this.caseSensitive ? text : text.toLowerCase();
      const needle = this.caseSensitive ? q : q.toLowerCase();
      let i = 0;
      while (i <= hay.length - needle.length) {
        const found = hay.indexOf(needle, i);
        if (found === -1) break;
        this.matches.push(found);
        i = found + needle.length;
      }
    }
    if (!this.matches.length) {
      this.index = -1;
      this.renderCount();
      return;
    }
    if (fromCaret) {
      const caret = this.editor.textarea.selectionStart;
      const at = this.matches.findIndex((m) => m >= caret);
      this.index = at === -1 ? 0 : at;
    } else {
      this.index = Math.min(this.index < 0 ? 0 : this.index, this.matches.length - 1);
    }
    this.renderCount();
    this.reveal();
  }

  step(dir) {
    if (!this.matches.length) return;
    this.index = (this.index + dir + this.matches.length) % this.matches.length;
    this.renderCount();
    this.reveal();
  }

  reveal() {
    const start = this.matches[this.index];
    if (start == null) return;
    this.editor.selectRange(start, start + this.input.value.length);
  }

  renderCount() {
    const total = this.matches.length;
    const shown = total ? this.index + 1 : 0;
    this.count.textContent = `${shown}/${total}`;
    this.count.classList.toggle('is-empty', total === 0 && this.input.value !== '');
  }

  replaceOne() {
    if (this.index < 0) return;
    const start = this.matches[this.index];
    const q = this.input.value;
    this.editor.replaceRange(start, start + q.length, this.replaceInput.value);
    this.scan();
  }

  replaceAll() {
    const q = this.input.value;
    const text = this.editor.getValue();
    if (!q) return;
    const re = new RegExp(escapeRe(q), this.caseSensitive ? 'g' : 'gi');
    const count = (text.match(re) || []).length;
    if (!count) return;
    const next = text.replace(re, this.replaceInput.value);
    // One undoable edit rather than a synthetic setValue.
    this.editor.replaceRange(0, text.length, next);
    this.scan();
  }

  /** Called after external edits so the count stays truthful. */
  refresh() {
    if (!this.el.hidden && this.input.value) this.scan();
  }
}
