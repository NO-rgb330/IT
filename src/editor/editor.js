// editor.js — a code editor without dependencies.
// A transparent <textarea> sits over a highlighted <pre>, so the caret and
// selection are native while the colours are ours.

import { highlightSource } from './highlight.js';
import { KEYWORDS } from '../interpreter/tokens.js';

const COMPLETIONS = [
  ...KEYWORDS.map((k) => ({ label: k, kind: 'keyword' })),
  { label: 'IT', kind: 'slot' },
];

export class CodeEditor {
  constructor(host) {
    this.host = host;
    this.value = '';
    this.faults = new Set();
    this.onChange = null;
    this.onCursor = null;
    this.onSave = null;
    this.completionEl = null;
    this.activeIndex = 0;
    this.items = [];
    this.lineCount = 1;
    this.build();
  }

  build() {
    this.host.innerHTML = '';

    const wrap = document.createElement('div');
    wrap.className = 'code-editor';

    this.gutterEl = document.createElement('div');
    this.gutterEl.className = 'gutter';

    const scroll = document.createElement('div');
    scroll.className = 'code-scroll';

    const pane = document.createElement('div');
    pane.className = 'code-pane';

    this.pre = document.createElement('pre');
    this.pre.className = 'code-highlight';
    this.pre.setAttribute('aria-hidden', 'true');

    this.textarea = document.createElement('textarea');
    this.textarea.className = 'code-input';
    this.textarea.spellcheck = false;
    this.textarea.setAttribute('autocapitalize', 'off');
    this.textarea.setAttribute('autocomplete', 'off');
    this.textarea.setAttribute('autocorrect', 'off');
    this.textarea.wrap = 'off';

    pane.append(this.pre, this.textarea);
    scroll.append(pane);
    wrap.append(this.gutterEl, scroll);
    this.host.append(wrap);

    this.scrollEl = scroll;
    this.pane = pane;

    scroll.addEventListener('scroll', () => {
      this.gutterEl.scrollTop = scroll.scrollTop;
      this.positionCompletion();
    });

    this.textarea.addEventListener('input', () => {
      this.value = this.textarea.value;
      this.render();
      this.onChange?.(this.value);
      this.updateCompletion();
    });

    this.textarea.addEventListener('keydown', (e) => this.onKeyDown(e));
    this.textarea.addEventListener('click', () => this.updateCursor());
    this.textarea.addEventListener('keyup', (e) => {
      if (!['ArrowUp', 'ArrowDown', 'Enter', 'Escape', 'Tab'].includes(e.key)) this.updateCursor();
    });
    this.textarea.addEventListener('blur', () => setTimeout(() => this.hideCompletion(), 120));
    this.textarea.addEventListener('scroll', () => {
      this.pre.scrollTop = this.textarea.scrollTop;
      this.pre.scrollLeft = this.textarea.scrollLeft;
    });
  }

  focus() { this.textarea.focus(); }

  setValue(text, { keepCursor = false } = {}) {
    const pos = this.textarea.selectionStart;
    this.value = text;
    this.textarea.value = text;
    if (keepCursor) {
      const p = Math.min(pos, text.length);
      this.textarea.setSelectionRange(p, p);
    }
    this.render();
    this.updateCursor();
  }

  getValue() { return this.textarea.value; }

  setFaults(lines) {
    this.faults = new Set(lines);
    this.render();
  }

  render() {
    const text = this.textarea.value;
    this.pre.innerHTML = highlightSource(text, this.faults) + '\n';
    this.renderGutter(text);
  }

  renderGutter(text) {
    const n = text.split('\n').length;
    if (n !== this.lineCount) {
      this.lineCount = n;
      const frag = document.createDocumentFragment();
      for (let i = 1; i <= n; i++) {
        const d = document.createElement('div');
        d.className = 'gutter__line' + (this.faults.has(i) ? ' err' : '');
        d.textContent = String(i);
        frag.append(d);
      }
      this.gutterEl.replaceChildren(frag);
    } else if (this.faults.size) {
      [...this.gutterEl.children].forEach((el, i) => {
        el.classList.toggle('err', this.faults.has(i + 1));
      });
    }
    this.markCurrentLine();
  }

  markCurrentLine() {
    const line = this.currentLine();
    [...this.gutterEl.children].forEach((el, i) => {
      el.classList.toggle('current', i + 1 === line);
    });
  }

  currentLine() {
    const pos = this.textarea.selectionStart;
    return this.value.slice(0, pos).split('\n').length;
  }

  currentCol() {
    const pos = this.textarea.selectionStart;
    const before = this.value.slice(0, pos);
    return pos - before.lastIndexOf('\n');
  }

  updateCursor() {
    this.markCurrentLine();
    this.onCursor?.(this.currentLine(), this.currentCol());
  }

  // --- editing helpers -----------------------------------------------------

  onKeyDown(e) {
    if (this.completionEl && this.visible) {
      if (e.key === 'ArrowDown') { e.preventDefault(); this.moveCompletion(1); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); this.moveCompletion(-1); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); this.acceptCompletion(); return; }
      if (e.key === 'Escape') { e.preventDefault(); this.hideCompletion(); return; }
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      this.insertText('    ');
      return;
    }

    if (e.key === 'Enter') {
      // Keep the current indentation on a new line.
      const pos = this.textarea.selectionStart;
      const lineStart = this.value.lastIndexOf('\n', pos - 1) + 1;
      const line = this.value.slice(lineStart, pos);
      const indent = /^[ ]*/.exec(line)[0];
      e.preventDefault();
      this.insertText('\n' + indent);
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      this.onSave?.();
      return;
    }

    // Ctrl+Space forces completion.
    if ((e.ctrlKey || e.metaKey) && e.key === ' ') {
      e.preventDefault();
      this.updateCompletion(true);
      return;
    }
  }

  insertText(text) {
    const { selectionStart: s, selectionEnd: e } = this.textarea;
    const v = this.textarea.value;
    this.textarea.value = v.slice(0, s) + text + v.slice(e);
    const p = s + text.length;
    this.textarea.setSelectionRange(p, p);
    this.value = this.textarea.value;
    this.render();
    this.onChange?.(this.value);
    this.updateCursor();
    this.updateCompletion();
  }

  // --- completion ----------------------------------------------------------

  wordBeforeCursor() {
    const pos = this.textarea.selectionStart;
    const before = this.value.slice(0, pos);
    const m = /[A-Za-z][A-Za-z0-9_]*$/.exec(before);
    return m ? m[0] : '';
  }

  updateCompletion(force = false) {
    const word = this.wordBeforeCursor();
    if (!force && word.length < 1) { this.hideCompletion(); return; }
    if (!word) { this.hideCompletion(); return; }

    const upper = word.toUpperCase();
    const items = COMPLETIONS
      .filter((c) => c.label.startsWith(upper) && c.label !== upper)
      .slice(0, 12);

    if (!items.length) { this.hideCompletion(); return; }

    this.items = items;
    this.activeIndex = 0;
    this.renderCompletion();
    this.visible = true;
    this.positionCompletion();
  }

  renderCompletion() {
    if (!this.completionEl) {
      this.completionEl = document.createElement('div');
      this.completionEl.className = 'completion';
      this.host.append(this.completionEl);
    }
    this.completionEl.replaceChildren(...this.items.map((c, i) => {
      const d = document.createElement('div');
      d.className = 'completion__item' + (i === this.activeIndex ? ' active' : '');
      d.innerHTML = `<span class="completion__kind">${c.kind}</span><span>${c.label}</span>`;
      d.addEventListener('mousedown', (e) => {
        e.preventDefault();
        this.activeIndex = i;
        this.acceptCompletion();
      });
      return d;
    }));
  }

  positionCompletion() {
    if (!this.completionEl || !this.visible) return;
    const pos = this.textarea.selectionStart;
    const before = this.value.slice(0, pos);
    const line = before.split('\n').length - 1;
    const col = before.length - before.lastIndexOf('\n') - 1;
    const cs = getComputedStyle(this.pre);
    const lh = parseFloat(cs.lineHeight) || 19;
    const cw = this.charWidth();
    const x = parseFloat(cs.paddingLeft) + col * cw;
    const y = parseFloat(cs.paddingTop) + (line + 1) * lh;
    this.completionEl.style.left = `${Math.max(0, x - this.scrollEl.scrollLeft)}px`;
    this.completionEl.style.top = `${y - this.scrollEl.scrollTop}px`;
  }

  charWidth() {
    if (this._cw) return this._cw;
    const probe = document.createElement('span');
    probe.textContent = 'M'.repeat(20);
    probe.style.cssText = `position:absolute;visibility:hidden;font-family:${getComputedStyle(this.pre).fontFamily};font-size:${getComputedStyle(this.pre).fontSize};white-space:pre`;
    this.host.append(probe);
    this._cw = probe.getBoundingClientRect().width / 20;
    probe.remove();
    return this._cw;
  }

  moveCompletion(d) {
    this.activeIndex = (this.activeIndex + d + this.items.length) % this.items.length;
    this.renderCompletion();
  }

  acceptCompletion() {
    const item = this.items[this.activeIndex];
    if (!item) return;
    const pos = this.textarea.selectionStart;
    const before = this.value.slice(0, pos);
    const m = /[A-Za-z][A-Za-z0-9_]*$/.exec(before);
    if (!m) { this.hideCompletion(); return; }
    const start = pos - m[0].length;
    this.textarea.setSelectionRange(start, pos);
    this.insertText(item.label);
    this.hideCompletion();
  }

  hideCompletion() {
    this.visible = false;
    if (this.completionEl) this.completionEl.remove();
    this.completionEl = null;
  }
}
