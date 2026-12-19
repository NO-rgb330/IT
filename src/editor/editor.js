// editor.js — a code editor without dependencies.
// A transparent <textarea> sits over a highlighted <pre>, so the caret and
// selection are native while the colours are ours.

import { highlightSource, highlightLine } from './highlight.js';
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
    this.hoverEl = null;
    /** Extra completion items supplied by the IDE (slots, MARKs, files). */
    this.contextItems = [];
    this.activeIndex = 0;
    this.items = [];
    this.lineCount = 1;
    this.build();
  }

  /**
   * Replace the context-sensitive completion set.
   * @param {{label:string, kind:string}[]} items
   */
  setContextItems(items) {
    this.contextItems = Array.isArray(items) ? items : [];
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

    // The textarea is the only thing that scrolls. Everything else (highlight
    // layer, gutter) has to be driven from it, or they drift out of sync and
    // the highlighted text no longer lines up with the line numbers.
    this.syncScroll();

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
    this.textarea.addEventListener('scroll', () => this.syncScroll(), { passive: true });

    // Wheel over the gutter should scroll the code, not do nothing.
    this.gutterEl.addEventListener('wheel', (e) => {
      this.textarea.scrollTop += e.deltaY;
      this.syncScroll();
      e.preventDefault();
    }, { passive: false });

    this.breakpoints = new Set();
    this.debugLine = 0;

    // Click a line number to toggle a breakpoint (F5 then runs to it).
    this.gutterEl.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      const rect = this.gutterEl.getBoundingClientRect();
      const line = Math.floor((e.clientY - rect.top - 6) / this.lineHeightPx()) + 1;
      if (line < 1 || line > this.lineCount) return;
      this.onToggleBreakpoint?.(line);
      e.preventDefault();
    });

    // Belt and braces: browsers coalesce scroll events and pause rAF in
    // background tabs, either of which leaves the gutter behind the text.
    // A cheap timer compare is immune to both.
    this.startScrollWatch();
  }

  /** Poll the textarea's offset on a timer; sync only when it moved. */
  startScrollWatch() {
    this.stopScrollWatch();
    this._lastTop = -1;
    this._lastLeft = -1;
    this._scrollTimer = setInterval(() => {
      // Stop if the editor was torn down (host.innerHTML = ... on last close).
      if (!this.textarea || !this.textarea.isConnected) { this.stopScrollWatch(); return; }
      const { scrollTop, scrollLeft } = this.textarea;
      if (scrollTop !== this._lastTop || scrollLeft !== this._lastLeft) {
        this._lastTop = scrollTop;
        this._lastLeft = scrollLeft;
        this.syncScroll();
      }
    }, 30);
  }

  stopScrollWatch() {
    if (this._scrollTimer) clearInterval(this._scrollTimer);
    this._scrollTimer = null;
  }

  /** Mirror the textarea's scroll offset onto the highlight layer and gutter. */
  syncScroll() {
    const { scrollTop, scrollLeft } = this.textarea;
    if (this.pre) {
      this.pre.scrollTop = scrollTop;
      this.pre.scrollLeft = scrollLeft;
    }
    if (this.gutterEl) this.gutterEl.scrollTop = scrollTop;
    if (this.pane) {
      this.pane.style.setProperty('--scroll-x', `${-scrollLeft}px`);
      this.pane.style.setProperty('--scroll-y', `${-scrollTop}px`);
    }
    this.positionCompletion?.();
  }

  focus() { this.textarea.focus(); }

  setValue(text, { keepCursor = false } = {}) {
    const pos = this.textarea.selectionStart;
    this.value = text;
    this.textarea.value = text;
    if (keepCursor) {
      const p = Math.min(pos, text.length);
      this.textarea.setSelectionRange(p, p);
    } else {
      // Opening a file must start at line 1. Without this the caret keeps the
      // previous document's offset, so a long file opens scrolled to the end.
      this.textarea.setSelectionRange(0, 0);
      this.textarea.scrollTop = 0;
      this.textarea.scrollLeft = 0;
    }
    this.render();
    this.syncScroll();
    this.updateCursor();
  }

  getValue() { return this.textarea.value; }

  /** Select an absolute character range and bring it into view. */
  selectRange(start, end) {
    const ta = this.textarea;
    ta.focus();
    ta.setSelectionRange(start, end);
    this.scrollSelectionIntoView();
    this.updateCursor();
  }

  /**
   * Replace a range through the textarea's own editing command, which keeps the
   * change on the native undo stack (one Ctrl+Z per replace).
   */
  replaceRange(start, end, text) {
    const ta = this.textarea;
    ta.focus();
    ta.setSelectionRange(start, end);
    let ok = false;
    try {
      ok = document.execCommand('insertText', false, text);
    } catch { ok = false; }
    if (!ok) {
      const v = ta.value;
      ta.value = v.slice(0, start) + text + v.slice(end);
      ta.setSelectionRange(start + text.length, start + text.length);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
    this.updateCursor();
  }

  /** Line height in CSS pixels, used to translate a line number into a scroll. */
  lineHeightPx() {
    const lh = parseFloat(getComputedStyle(this.textarea).lineHeight);
    return Number.isFinite(lh) && lh > 0 ? lh : 19;
  }

  /** Put the caret at the start of a 1-based line and scroll it into view. */
  goToLine(n) {
    const lines = this.textarea.value.split('\n');
    const line = Math.max(1, Math.min(Math.round(n) || 1, lines.length));
    let pos = 0;
    for (let i = 0; i < line - 1; i++) pos += lines[i].length + 1;
    this.textarea.focus();
    this.textarea.setSelectionRange(pos, pos);
    this.scrollSelectionIntoView();
    this.updateCursor();
    return line;
  }

  scrollSelectionIntoView() {
    const ta = this.textarea;
    const pos = ta.selectionStart;
    const line = ta.value.slice(0, pos).split('\n').length;
    const lh = this.lineHeightPx();
    const top = (line - 1) * lh;
    const view = ta.clientHeight;
    if (top < ta.scrollTop || top > ta.scrollTop + view - lh) {
      ta.scrollTop = Math.max(0, top - view / 3);
    }
    this.syncScroll();
  }

  setFaults(lines) {
    this.faults = new Set(lines);
    this.render();
  }

  /** Lines that carry a breakpoint dot in the gutter. */
  setBreakpoints(lines) {
    this.breakpoints = new Set(lines);
    this.renderGutter(this.textarea.value);
  }

  /** Highlight the statement the debugger is parked on (0 = none). */
  setDebugLine(line) {
    this.debugLine = line;
    this.renderGutter(this.textarea.value);
  }

  render() {
    const text = this.textarea.value;
    const html = this.highlightText(text);
    // Replacing the whole overlay on every keystroke re-parses 1,400 lines of
    // HTML. When only one line changed, patch just that line instead.
    const prev = this._renderedLines;
    const next = html.split('\n');
    if (prev && prev.length === next.length) {
      let changed = -1;
      for (let i = 0; i < next.length; i++) {
        if (prev[i] === next[i]) continue;
        if (changed !== -1) { changed = -2; break; }
        changed = i;
      }
      if (changed >= 0 && this.pre.children[changed]) {
        const span = document.createElement('span');
        span.innerHTML = next[changed];
        this.pre.replaceChild(span, this.pre.children[changed]);
        this._renderedLines = next;
        this.renderGutter(text);
        return;
      }
    }
    this.pre.innerHTML = html + '\n';
    this._renderedLines = next;
    this.renderGutter(text);
  }

  /**
   * Syntax-highlight whole files cheaply: lines are pure functions of their own
   * text (a comment only starts a line), so split on newlines, re-highlight
   * only the lines that changed, and reuse the rest from a cache.
   */
  highlightText(text) {
    // The fault set is part of the cache key, not just the text: marking a line
    // as faulty changes its HTML even though the source is identical. The set
    // is small, so this stays cheap; with no faults it is a single compare.
    const faultKey = this.faults.size ? [...this.faults].sort((a, b) => a - b).join(',') : '';
    const key = `${faultKey}\u0000${text}`;
    if (key !== this.highlightKey) {
      const prev = this.highlightLines;
      const next = text.split('\n');
      const out = next.map((line, i) => {
        const fault = this.faults.has(i + 1);
        const cached = prev?.[i];
        if (cached && cached.text === line && cached.fault === fault) return cached.html;
        return highlightLine(line, { faultLine: fault });
      });
      this.highlightKey = key;
      this.highlightLines = next.map((line, i) => ({
        text: line,
        fault: this.faults.has(i + 1),
        html: out[i],
      }));
      return out.join('\n');
    }
    return this.highlightLines.map((l) => l.html).join('\n');
  }

  renderGutter(text) {
    const n = text.split('\n').length;
    if (n !== this.lineCount) {
      this.lineCount = n;
      const frag = document.createDocumentFragment();
      for (let i = 1; i <= n; i++) {
        const d = document.createElement('div');
        d.className = 'gutter__line';
        d.textContent = String(i);
        frag.append(d);
      }
      this.gutterEl.replaceChildren(frag);
    }
    // Re-applying classes across every line is only worth it when there is
    // something to show; a plain file skips it entirely.
    if (this.faults.size || this.breakpoints?.size || this.debugLine) {
      [...this.gutterEl.children].forEach((el, i) => {
        const line = i + 1;
        el.classList.toggle('err', this.faults.has(line));
        el.classList.toggle('bp', !!this.breakpoints?.has(line));
        el.classList.toggle('dbg', line === this.debugLine);
      });
    }
    this.markCurrentLine();
  }

  markCurrentLine() {
    const line = this.currentLine();
    [...this.gutterEl.children].forEach((el, i) => {
      el.classList.toggle('current', i + 1 === line);
      if (this.heat) {
        const n = this.heat.get(i + 1) ?? 0;
        el.style.setProperty('--heat', n ? String(Math.max(0.15, n / this.heatMax)) : '');
      }
    });
  }

  /**
   * Shade the gutter by how often each line executed (profile mode).
   * @param {Map<number, number>} counts line -> executions
   * @param {number} max the hottest count, for normalising
   */
  setHeat(counts, max = 1) {
    this.heat = counts?.size ? new Map(counts) : null;
    this.heatMax = Math.max(1, max || 1);
    this.gutterEl.classList.toggle('is-heat', !!this.heat);
    this.markCurrentLine();
  }

  currentLine() {
    const pos = this.textarea.selectionStart;
    return this.value.slice(0, pos).split('\n').length;
  }

  /** The identifier under the caret, for F1 / hover without a mouse. */
  wordAtCursor() {
    const pos = this.textarea.selectionStart;
    return this.wordAt(pos) || this.wordAt(Math.max(0, pos - 1));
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
      if (e.shiftKey) this.onSaveAll?.();
      else this.onSave?.();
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
    this.onBeforeComplete?.();
    const word = this.wordBeforeCursor();
    if (!force && word.length < 1) { this.hideCompletion(); return; }
    if (!word) { this.hideCompletion(); return; }

    const upper = word.toUpperCase();
    const seen = new Set();
    const items = [...this.contextItems, ...COMPLETIONS]
      .filter((c) => {
        const label = c.upper || c.label.toUpperCase();
        if (!label.startsWith(upper) || label === upper) return false;
        if (seen.has(label)) return false;      // context item wins over keyword
        seen.add(label);
        return true;
      })
      .slice(0, 14);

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

  // --- hover docs ----------------------------------------------------------

  /** Word at an absolute offset in the buffer, or '' when not on one. */
  wordAt(offset) {
    const text = this.value;
    let start = offset;
    let end = offset;
    while (start > 0 && /[A-Za-z0-9_]/.test(text[start - 1])) start--;
    while (end < text.length && /[A-Za-z0-9_]/.test(text[end])) end++;
    return text.slice(start, end);
  }

  /** Word under the mouse, using the highlight layer (the textarea is opaque to hits). */
  wordAtPoint(clientX, clientY) {
    const rect = this.textarea.getBoundingClientRect();
    if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) return '';
    const line = Math.floor((clientY - rect.top + this.textarea.scrollTop) / (this.lineHeightPx() || 19));
    const col = Math.round((clientX - rect.left + this.textarea.scrollLeft) / this.charWidth());
    const lines = this.value.split('\n');
    if (line < 0 || line >= lines.length) return '';
    const text = lines[line];
    const clamped = Math.max(0, Math.min(col, text.length));
    // Snap to whichever token character is nearest.
    for (const probe of [clamped, clamped - 1]) {
      if (probe >= 0 && probe < text.length && /[A-Za-z0-9_]/.test(text[probe])) {
        return { word: this.wordIn(text, probe), line: line + 1 };
      }
    }
    return '';
  }

  wordIn(text, offset) {
    let start = offset;
    let end = offset;
    while (start > 0 && /[A-Za-z0-9_]/.test(text[start - 1])) start--;
    while (end < text.length && /[A-Za-z0-9_]/.test(text[end])) end++;
    return text.slice(start, end);
  }

  lineHeightPx() {
    if (this._lh) return this._lh;
    const cs = getComputedStyle(this.pre);
    this._lh = parseFloat(cs.lineHeight) || 19;
    return this._lh;
  }

  /** Show a documentation card for a word at page coordinates. */
  showHover(info, clientX, clientY) {
    this.hideHover();
    if (!info) return;
    const el = document.createElement('div');
    el.className = 'hoverdoc';
    el.setAttribute('role', 'dialog');

    const head = document.createElement('div');
    head.className = 'hoverdoc__head';
    const name = document.createElement('span');
    name.className = 'hoverdoc__name';
    name.textContent = info.name;
    head.append(name);
    if (info.title) {
      const t = document.createElement('span');
      t.className = 'hoverdoc__title';
      t.textContent = info.title;
      head.append(t);
    }
    el.append(head);

    if (info.signature) {
      const sig = document.createElement('div');
      sig.className = 'hoverdoc__sig';
      sig.textContent = info.signature;
      el.append(sig);
    }

    if (info.body) {
      const body = document.createElement('div');
      body.className = 'hoverdoc__body';
      body.textContent = info.body;
      el.append(body);
    }

    if (info.related?.length) {
      const rel = document.createElement('div');
      rel.className = 'hoverdoc__rel';
      rel.textContent = `Related: ${info.related.join(', ')}`;
      el.append(rel);
    }

    this.host.append(el);
    // Keep the card inside the editor.
    const host = this.host.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    const left = Math.max(8, Math.min(clientX - host.left + 12, host.width - box.width - 8));
    const top = Math.max(8, Math.min(clientY - host.top + 18, host.height - box.height - 8));
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    this.hoverEl = el;
  }

  hideHover() {
    if (this.hoverEl) this.hoverEl.remove();
    this.hoverEl = null;
  }
}
