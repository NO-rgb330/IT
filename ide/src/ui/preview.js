// preview.js — render IT windows as floating DOM windows.
// Implements the host interface the runtime calls (§4.24 - §4.32, §4.41 - §4.43).

import { COLORS } from '../editor/highlight.js';
import { formatInt } from '../interpreter/runtime.js';

export class PreviewPane {
  constructor(root) {
    this.root = root;
    this.windows = new Map(); // handle -> { el, body, stack, visible }
    this.nextHandle = 1;
    this.active = null;
    this.rowStack = [];
    this.slotWatchers = new Map(); // slot -> Set<element>
    this.colors = new Map();       // handle -> COLOR
    this.build();
  }

  build() {
    this.root.innerHTML = '';
    this.canvas = document.createElement('div');
    this.canvas.className = 'preview-canvas';
    this.root.append(this.canvas);

    this.empty = document.createElement('div');
    this.empty.className = 'preview-empty';
    this.empty.textContent = 'No windows yet — run a program that uses WIN';
    this.root.append(this.empty);
  }

  reset() {
    this.windows.clear();
    this.nextHandle = 1;
    this.active = null;
    this.rowStack = [];
    this.slotWatchers.clear();
    this.colors.clear();
    this.canvas.replaceChildren();
    this.empty.style.display = '';
  }

  get hasWindows() { return this.windows.size > 0; }

  requireActive(line) {
    if (!this.active) {
      const err = new Error('RUNTIME FAULT BAD HANDLE');
      err.fault = 'BAD HANDLE';
      err.line = line;
      throw err;
    }
    return this.windows.get(this.active);
  }

  // --- runtime host interface ---------------------------------------------
  // Contract used by src/interpreter/runtime.js:
  //   win(title) -> handle          pos(x, y)       size(w, h)
  //   close(handle|null)            hide(handle)    show(handle)
  //   color(n)                      beginRow()      endRow()
  //   text(value, slot|undefined)   bar(slot, max)  box(slot, runtime)
  //   button(label, node)

  win(title) {
    const handle = this.nextHandle++;
    const el = document.createElement('div');
    el.className = 'itwin';
    el.style.left = '20px';
    el.style.top = '20px';
    el.style.width = '320px';
    el.style.height = '220px';

    const titleEl = document.createElement('div');
    titleEl.className = 'itwin__title';
    titleEl.textContent = title;

    const body = document.createElement('div');
    body.className = 'itwin__body';

    el.append(titleEl, body);
    this.canvas.append(el);

    const wi = { handle, el, body, visible: true, color: 7, title };
    this.windows.set(handle, wi);
    this.colors.set(handle, 7);
    this.active = handle;
    el.style.color = COLORS[7];
    this.empty.style.display = 'none';
    this.growCanvas();
    return handle;
  }

  pos(x, y) {
    const wi = this.requireActive();
    wi.el.style.left = `${x}px`;
    wi.el.style.top = `${y}px`;
    this.growCanvas();
  }

  size(w, h) {
    const wi = this.requireActive();
    wi.el.style.width = `${w}px`;
    wi.el.style.height = `${h}px`;
    this.growCanvas();
  }

  close(handle) {
    if (handle === null) {
      if (!this.active) throw badHandle();
      handle = this.active;
    }
    const wi = this.windows.get(handle);
    if (!wi) throw badHandle();
    wi.el.classList.add('is-closing');
    setTimeout(() => wi.el.remove(), 130);
    this.windows.delete(handle);
    this.colors.delete(handle);

    if (this.active === handle) {
      // Most recently created still-open window becomes active (§4.27).
      const open = [...this.windows.keys()].sort((a, b) => b - a);
      this.active = open.length ? open[0] : null;
    }
    this.rowStack = [];
    if (!this.windows.size) this.empty.style.display = '';
  }

  hide(handle) {
    const wi = this.windows.get(handle);
    if (!wi) throw badHandle();
    wi.visible = false;
    wi.el.style.display = 'none';
  }

  show(handle) {
    const wi = this.windows.get(handle);
    if (!wi) throw badHandle();
    if (!wi.visible) {
      wi.visible = true;
      wi.el.style.display = '';
      this.active = handle;
    }
  }

  color(n) {
    const wi = this.requireActive();
    wi.color = n;
    wi.el.style.color = COLORS[n];
  }

  beginRow() {
    const wi = this.requireActive();
    const row = document.createElement('div');
    row.className = 'it-row';
    (this.rowStack.at(-1) || wi.body).append(row);
    this.rowStack.push(row);
  }

  endRow() {
    this.rowStack.pop();
  }

  container() {
    return this.rowStack.at(-1) || this.requireActive().body;
  }

  text(value, slot = null, runtime = null) {
    const parent = this.container();
    const el = document.createElement('span');

    if (slot !== null && slot !== undefined) {
      el.className = 'it-text it-text--live';
      this.watch(slot, el, (v) => {
        el.textContent = formatInt(v);
        el.classList.remove('flash');
        void el.offsetWidth;
        el.classList.add('flash');
      }, runtime ? runtime.get(slot) : 0);
    } else {
      el.className = 'it-text';
      el.textContent = value;
    }
    parent.append(el);
  }

  bar(slot, max, runtime = null) {
    const parent = this.container();
    const wrap = document.createElement('div');
    wrap.className = 'it-bar';
    const fill = document.createElement('div');
    fill.className = 'it-bar__fill';
    fill.style.background = 'currentColor';
    wrap.append(fill);
    parent.append(wrap);

    const apply = (v) => {
      const clamped = Math.max(0, Math.min(v, max));
      fill.style.width = `${(clamped / max) * 100}%`;
      fill.classList.remove('sheen');
      void fill.offsetWidth;
      fill.classList.add('sheen');
    };
    this.watch(slot, fill, apply, runtime ? runtime.get(slot) : 0);
  }

  box(slot, runtime) {
    const parent = this.container();
    const input = document.createElement('input');
    input.className = 'it-box';
    input.type = 'text';
    input.spellcheck = false;
    input.value = formatInt(runtime?.get?.(slot) ?? 0);
    input.addEventListener('change', () => {
      const n = parseInt(input.value, 10);
      if (Number.isFinite(n)) runtime?.set?.(slot, n);
      else input.value = formatInt(runtime?.get?.(slot) ?? 0);
    });
    parent.append(input);
    this.watch(slot, input, (v) => {
      if (document.activeElement !== input) input.value = formatInt(v);
    });
  }

  button(label, onClick) {
    const parent = this.container();
    const btn = document.createElement('button');
    btn.className = 'it-btn';
    btn.type = 'button';
    btn.textContent = label;
    btn.addEventListener('click', () => onClick());
    parent.append(btn);
    return btn;
  }

  // --- live slot binding ---------------------------------------------------

  /** Bind an element's renderer to a slot; returns an unbind function. */
  watch(slot, el, apply, initial) {
    this._apply ??= new WeakMap();
    this._apply.set(el, apply);
    if (!this.slotWatchers.has(slot)) this.slotWatchers.set(slot, new Set());
    this.slotWatchers.get(slot).add(el);
    if (initial !== undefined) apply(initial);
    return () => {
      this._apply?.delete(el);
      const set = this.slotWatchers.get(slot);
      if (!set) return;
      set.delete(el);
      if (!set.size) this.slotWatchers.delete(slot);
    };
  }

  notifySlot(slot, value) {
    const set = this.slotWatchers.get(slot);
    if (!set) return;
    for (const el of [...set]) {
      const fn = this._apply?.get(el);
      if (fn) fn(value);
    }
  }

  growCanvas() {
    let w = 0;
    let h = 0;
    for (const wi of this.windows.values()) {
      const l = parseFloat(wi.el.style.left) || 0;
      const t = parseFloat(wi.el.style.top) || 0;
      w = Math.max(w, l + (parseFloat(wi.el.style.width) || 0));
      h = Math.max(h, t + (parseFloat(wi.el.style.height) || 0));
    }
    this.canvas.style.width = `${w + 20}px`;
    this.canvas.style.height = `${h + 20}px`;
  }
}

function badHandle() {
  const err = new Error('RUNTIME FAULT BAD HANDLE');
  err.fault = 'BAD HANDLE';
  return err;
}
