// main.js — wire the IDE together.

import { VFS, ROOT, basename, dirname, joinPath, seedIfEmpty, normalize } from './fs/vfs.js';
import { CodeEditor } from './editor/editor.js';
import { ConsolePane } from './ui/console.js';
import { PreviewPane } from './ui/preview.js';
import { TerminalPane } from './ui/terminal.js';
import { Runner } from './ui/runner.js';
import { FindBar } from './ui/findbar.js';
import { IT_MANUAL } from './docs/it-manual.js';
import { lookupKeyword } from './docs/docs.js';
import { lint } from './docs/lint.js';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

/**
 * Slots, MARK labels and filenames found in the current buffer, so completion
 * offers what this program actually uses rather than only the keyword list.
 */
function completionContext() {
  const text = state.editor?.getValue() ?? '';
  if (!text) return [];
  const items = [];
  const seen = new Set();
  const add = (label, kind) => {
    if (!label || seen.has(label)) return;
    seen.add(label);
    items.push({ label, upper: label.toUpperCase(), kind });
  };

  const slots = new Set();
  for (const m of text.matchAll(/\bIT(\d+)\b/g)) slots.add(Number(m[1]));
  if (slots.size) add('IT', 'slot');
  for (const n of [...slots].sort((a, b) => a - b)) add(`IT${n}`, 'slot');

  for (const m of text.matchAll(/^\s*MARK\s+([A-Za-z_][\w]*)/gim)) add(m[1], 'mark');

  for (const line of text.split('\n')) {
    for (const f of line.match(/[A-Za-z0-9_./-]+\.it\b/g) ?? []) add(f, 'file');
  }
  return items;
}

// Bump when SEED_FILES gains new starters; existing projects top up once.
const SEED_VERSION = 2;

const SEED_FILES = {
  // The language manual ships with the IDE so `cat it-lang.txt` in the
  // Terminal and Help > IT Language Reference both work offline.
  'it-lang.txt': IT_MANUAL,
  'program1.it': [
    '# MEMORY MAP',
    '# - IT1 = VAL1',
    '# - IT2 = VAL2',
    '# - IT3 = SUM',
    '',
    'SAY WELCOME',
    'ASK IT1 ENTER A NUMBER',
    'ASK IT2 ENTER ANOTHER NUMBER',
    'SET IT3 0',
    'ADD IT3 IT1',
    'ADD IT3 IT2',
    'SAY IT3',
    '',
  ].join('\n'),
  'hello.it': [
    '# Hello, IT',
    'SAY Hello from the IT IDE',
    'SET IT1 6',
    'SAY Aegis-style math:',
    'ADD IT1 4',
    'MULTI IT1 2',
    'SAY IT1',
    '',
  ].join('\n'),
  'aegis_station_demo.it': [
    '# AEGIS STATION - trimmed demo',
    'SET IT1 6',
    'SET IT2 100',
    'SET IT3 100',
    'SET IT6 100',
    'SET IT7 0',
    '',
    'WIN IT90 AEGIS STATION CONTROL',
    'POS 20 20',
    'SIZE 380 320',
    'COLOR 2',
    '',
    'TEXT STATION STATUS',
    'TEXT ---------------',
    'ROW',
    '    TEXT OXYGEN:',
    '    BAR IT2 100',
    'ROW',
    '    TEXT POWER:',
    '    BAR IT3 100',
    'ROW',
    '    TEXT HULL:',
    '    BAR IT6 100',
    'TEXT ---------------',
    'ROW',
    '    TEXT DAY:',
    '    TEXT IT7',
    '    TEXT CREW:',
    '    TEXT IT1',
    '',
    'BTN RUN SHIFT',
    '    ADD IT7 1',
    '    RANDIT IT41 1 TO 5',
    '    SUB IT2 IT41',
    '    RANDIT IT42 M 4 TO 2',
    '    ADD IT3 IT42',
    '    RANDIT IT44 1 TO 10',
    '    IF IT44 IS 1',
    '        SAY MICROMETEOR STRIKE',
    '        SUB IT6 15',
    '    ELIF IT44 IS 2',
    '        SAY SUPPLY CACHE FOUND',
    '    IF IT2 LESS 0',
    '        SET IT2 0',
    '    IF IT3 LESS 0',
    '        SET IT3 0',
    '    IF IT6 LESS 0',
    '        SET IT6 0',
    '    BEEP',
    '',
    'BTN REPAIR HULL',
    '    ADD IT6 20',
    '    IF IT6 MORE 100',
    '        SET IT6 100',
    '    SAY HULL REPAIRED',
    '',
    'SAY STATION READY',
    '',
  ].join('\n'),
};

const state = {
  vfs: null,
  openFiles: [],   // absolute paths
  active: null,    // absolute path
  dirty: new Map(), // path -> unsaved content
  saved: new Map(), // path -> last-saved content
  editor: null,
  shell: null,
  expanded: new Set([ROOT, `${ROOT}/it`]),
  selectedPath: null, // tree selection, for F2 / Delete
  draftTimer: null,
  find: null,         // FindBar instance
  breakpoints: new Map(), // path -> Set<line>
  debugLast: new Map(),   // slot -> value at the previous pause
};

// ---------------------------------------------------------------- utilities

function toast(msg, ms = 2600) {
  const wrap = $('#toasts');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  wrap.append(el);
  setTimeout(() => {
    el.classList.add('is-leaving');
    setTimeout(() => el.remove(), 220);
  }, ms);
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

/** Ask for a RANDIT seed (Shift+Enter on Run). Blank means unseeded. */
function promptSeed() {
  return new Promise((resolve) => {
    modal({
      title: 'Run with seed',
      label: 'Seed for RANDIT/RANDNO (blank = random)',
      value: '',
      confirmText: 'Run',
      allowEmpty: true,
      onConfirm: (raw) => {
        const t = String(raw ?? '').trim();
        resolve(t === '' ? undefined : (Number(t) >>> 0));
      },
    });
  });
}

// --- formatting --------------------------------------------------------------

/**
 * Re-indent to 4 spaces per level and normalise keyword case. The block
 * structure is read from the *existing* indentation (the language is
 * indentation-based), so nothing is ever moved into or out of a block.
 * Comments and blank lines are preserved.
 */
function formatSource(src) {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  const stack = [0];          // indent widths of the enclosing blocks
  const width = (s) => s.replace(/\t/g, '    ').length;

  for (const raw of lines) {
    if (!raw.trim()) { out.push(''); continue; }
    const indent = width(/^[ \t]*/.exec(raw)[0]);
    while (stack.length > 1 && indent < stack[stack.length - 1]) stack.pop();
    if (indent > stack[stack.length - 1]) stack.push(indent);
    const depth = stack.length - 1;

    const trimmed = raw.trim();
    let text = trimmed;
    if (!trimmed.startsWith('#')) {
      const m = /^([A-Za-z]+)([\s\S]*)$/.exec(trimmed);
      if (m) text = m[1].toUpperCase() + m[2].replace(/\s+$/, '');
    }
    out.push('    '.repeat(depth) + text);
  }
  // Trim leading/trailing blank lines the way most formatters do.
  while (out.length && !out[0]) out.shift();
  while (out.length && !out[out.length - 1]) out.pop();
  return out.join('\n');
}

/** Starter programs offered by New File from Template. */
const TEMPLATES = {
  console: {
    name: 'Console app',
    hint: 'SAY / ASK / arithmetic',
    filename: 'console.it',
    source: [
      '# Console app',
      'SAY Hello!',
      'ASK IT1 What is your name',
      'SAY Nice to meet you,',
      'SAY IT1',
      '',
    ].join('\n'),
  },
  gui: {
    name: 'GUI app',
    hint: 'WIN / ROW / BTN',
    filename: 'gui.it',
    source: [
      '# GUI app',
      'WIN IT1 My App',
      'SET IT2 0',
      'ROW',
      '    TEXT Count: IT2',
      '    BTN Add',
      '        ADD IT2 1',
      'SAY Click Add in the Preview.',
      '',
    ].join('\n'),
  },
  aegis: {
    name: 'AEGIS-style sim',
    hint: 'slots as game state',
    filename: 'sim.it',
    source: [
      '# Simple station simulation',
      'SET IT1 100',
      'SET IT2 100',
      'SET IT3 0',
      'WIN IT9 Station',
      'LOOP 5',
      '    ADD IT3 1',
      '    SUB IT2 7',
      '    IF IT2 LESS 40',
      '        SUB IT1 10',
      '    ROW',
      '        TEXT Day IT3',
      '        BAR IT1 100',
      '        BAR IT2 100',
      'SAY Simulation complete.',
      '',
    ].join('\n'),
  },
  tests: {
    name: 'Test file',
    hint: 'self-checking program',
    filename: 'tests.it',
    source: [
      '# Tiny self-checking test file',
      'SET IT1 0',
      'SET IT2 2',
      'MULTI IT2 21',
      'IF IT2 IS 42',
      '    ADD IT1 1',
      'IF IT1 IS 1',
      '    SAY ok',
      'ELSE',
      '    SAY failed',
      '',
    ].join('\n'),
  },
};

// --- sharing / export --------------------------------------------------------

/** Base64url of UTF-8 text, so a whole program can live in the URL hash. */
function encodeSource(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeSource(code) {
  const b64 = code.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function shareUrl(path, source) {
  const base = location.origin + location.pathname;
  return `${base}#${encodeSource(JSON.stringify({ name: basename(path), source }))}`;
}

/**
 * A single self-contained HTML file that runs the program when opened.
 * It embeds the interpreter by reference to the deployed IDE, so the export
 * stays small, but falls back to a plain listing when opened offline.
 */
function standaloneHtml(name, source) {
  const title = escapeHtml(name.replace(/\.it$/i, ''));
  const code = escapeHtml(source);
  const base = location.origin + location.pathname;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} — IT program</title>
<style>
  body { background:#000; color:#e6e6e6; font:14px/1.6 Consolas, monospace; margin:0; padding:24px; }
  h1 { font-size:15px; font-weight:600; margin:0 0 12px; }
  pre { background:#0b0b0b; border:1px solid #2a2a2a; border-radius:6px; padding:12px; overflow:auto; }
  a { color:#cf8e6d; }
  #out { white-space:pre-wrap; margin-top:12px; }
</style>
</head>
<body>
<h1>${title}</h1>
<pre>${code}</pre>
<p><a href="${escapeHtml(base)}">Open in IT IDE</a> to run or edit this program.</p>
<div id="out"></div>
</body>
</html>
`;
}

/** Load a program shared through the URL hash, if there is one. */
async function loadSharedProgram() {
  const hash = location.hash.replace(/^#/, '');
  if (!hash) return false;
  let data;
  try { data = JSON.parse(decodeSource(hash)); } catch { return false; }
  if (!data?.source) return false;
  const name = (data.name || 'shared.it').replace(/[^\w.\- ]/g, '');
  const path = `${ROOT}/it/${name}`;
  await state.vfs.writeFile(path, data.source);
  history.replaceState(null, '', location.pathname);
  await openFile(path);
  toast(`Opened shared program ${name}`);
  return true;
}

function modal({ title, label, value = '', confirmText = 'OK', allowEmpty = false, onConfirm }) {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'modal-backdrop';
    back.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
        <div class="modal__head">${escapeHtml(title)}</div>
        <div class="modal__body">
          <label style="display:flex;flex-direction:column;gap:6px">
            <span style="color:var(--fg-dim)">${escapeHtml(label)}</span>
            <input type="text" value="${escapeHtml(value)}">
          </label>
        </div>
        <div class="modal__foot">
          <button class="btn" data-cancel>Cancel</button>
          <button class="btn btn--primary" data-ok>${escapeHtml(confirmText)}</button>
        </div>
      </div>`;
    document.body.append(back);
    const input = back.querySelector('input');
    input.focus();
    input.select();

    const close = (result) => {
      back.remove();
      resolve(result);
      if (result) onConfirm?.(result);
    };
    const ok = () => {
      const v = input.value.trim();
      // A blank value is meaningful for prompts that allow it (seed).
      if (!v && !allowEmpty) { close(null); return; }
      close(v);
    };
    back.querySelector('[data-ok]').addEventListener('click', ok);
    back.querySelector('[data-cancel]').addEventListener('click', () => close(null));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); ok(); }
      if (e.key === 'Escape') close(null);
    });
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(null); });
  });
}

/**
 * A filterable list dialog (used by Go to File). Items are
 * { label, detail, value }. Resolves the chosen item, or null.
 */
function pickerModal({ title, items, empty = 'Nothing found' }) {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'modal-backdrop';
    back.innerHTML = `
      <div class="modal modal--picker" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
        <div class="modal__head">${escapeHtml(title)}</div>
        <div class="modal__body">
          <input class="picker__input" type="text" placeholder="Type to filter…" aria-label="Filter">
          <div class="picker__list" role="listbox"></div>
        </div>
        <div class="modal__foot">
          <button class="btn" data-cancel>Cancel</button>
        </div>
      </div>`;
    document.body.append(back);

    const input = back.querySelector('.picker__input');
    const list = back.querySelector('.picker__list');
    let visible = items.slice();
    let cursor = 0;

    const done = (item) => { back.remove(); resolve(item); };

    const draw = () => {
      list.replaceChildren();
      if (!visible.length) {
        list.innerHTML = `<div class="picker__empty">${escapeHtml(empty)}</div>`;
        return;
      }
      cursor = Math.max(0, Math.min(cursor, visible.length - 1));
      visible.forEach((item, i) => {
        const row = document.createElement('button');
        row.className = 'picker__item' + (i === cursor ? ' is-active' : '');
        row.setAttribute('role', 'option');
        row.innerHTML = `<span class="picker__label">${escapeHtml(item.label)}</span>
          <span class="picker__detail">${escapeHtml(item.detail ?? '')}</span>`;
        row.addEventListener('click', () => done(item));
        list.append(row);
      });
      list.children[cursor]?.scrollIntoView({ block: 'nearest' });
    };

    const filter = () => {
      const q = input.value.trim().toLowerCase();
      visible = q
        ? items.filter((i) => `${i.label} ${i.detail ?? ''}`.toLowerCase().includes(q))
        : items.slice();
      cursor = 0;
      draw();
    };

    input.addEventListener('input', filter);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); cursor++; draw(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); cursor--; draw(); }
      else if (e.key === 'Enter') { e.preventDefault(); if (visible[cursor]) done(visible[cursor]); }
      else if (e.key === 'Escape') { e.preventDefault(); done(null); }
    });
    back.querySelector('[data-cancel]').addEventListener('click', () => done(null));
    back.addEventListener('mousedown', (e) => { if (e.target === back) done(null); });

    filter();
    input.focus();
  });
}

/** A yes/no dialog. Resolves true when confirmed. */
function confirmModal({ title, message, confirmText = 'Delete', danger = false }) {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'modal-backdrop';
    back.innerHTML = `
      <div class="modal" role="alertdialog" aria-modal="true" aria-label="${escapeHtml(title)}">
        <div class="modal__head">${escapeHtml(title)}</div>
        <div class="modal__body">
          <p style="margin:0;color:var(--fg-dim);line-height:1.5">${escapeHtml(message)}</p>
        </div>
        <div class="modal__foot">
          <button class="btn" data-cancel>Cancel</button>
          <button class="btn ${danger ? 'btn--danger' : 'btn--primary'}" data-ok>${escapeHtml(confirmText)}</button>
        </div>
      </div>`;
    document.body.append(back);
    const done = (v) => { back.remove(); resolve(v); };
    back.querySelector('[data-ok]').addEventListener('click', () => done(true));
    back.querySelector('[data-cancel]').addEventListener('click', () => done(false));
    back.querySelector('[data-ok]').focus();
    back.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') done(false);
      if (e.key === 'Enter') done(true);
    });
    back.addEventListener('mousedown', (e) => { if (e.target === back) done(false); });
  });
}

// ---------------------------------------------------------------- project tree

function iconFor(node) {
  if (node.kind === 'dir') {
    return '<svg class="ico" viewBox="0 0 16 16" fill="#d8a44a"><path d="M1 3.5A1.5 1.5 0 012.5 2h3.3l1.6 1.8h6.1A1.5 1.5 0 0115 5.3v7.2a1.5 1.5 0 01-1.5 1.5h-11A1.5 1.5 0 011 12.5v-9z"/></svg>';
  }
  const ext = node.name.split('.').pop().toLowerCase();
  if (ext === 'it') {
    return '<svg class="ico" viewBox="0 0 16 16" fill="#cc7832"><path d="M9 1H4a1 1 0 00-1 1v12a1 1 0 001 1h8a1 1 0 001-1V5L9 1z"/></svg>';
  }
  if (ext === 'txt' || ext === 'md') {
    return '<svg class="ico" viewBox="0 0 16 16" fill="#8a8f98"><path d="M9 1H4a1 1 0 00-1 1v12a1 1 0 001 1h8a1 1 0 001-1V5L9 1z"/></svg>';
  }
  return '<svg class="ico" viewBox="0 0 16 16" fill="#6f7378"><path d="M9 1H4a1 1 0 00-1 1v12a1 1 0 001 1h8a1 1 0 001-1V5L9 1z"/></svg>';
}

let treeRendering = false;
let treeQueued = false;

// ---------------------------------------------------------------- import / export

/** Read dropped or picked files into `dir`, then reveal them. */
async function importDroppedFiles(dataTransfer, dir = `${ROOT}/it`) {
  const files = [...(dataTransfer?.files ?? [])];
  if (!files.length) return;
  let added = 0;
  for (const f of files) {
    // Only text-ish files: the VFS stores strings, and a binary blob would
    // corrupt silently, so skip images/archives with a message instead.
    if (!/^text\/|javascript|json|xml|^$/.test(f.type)) {
      toast(`${f.name}: only text files can be imported`);
      continue;
    }
    const target = joinPath(dir, f.name);
    await state.vfs.writeFile(target, await f.text());
    added++;
  }
  if (added) {
    state.expanded.add(dir);
    await renderTree();
    toast(`Imported ${added} file${added === 1 ? '' : 's'} into ${dir.replace(ROOT, '~')}`);
  }
}

async function renderTree() {
  // Guard against re-entrant calls (openFile → renderTree while already drawing).
  if (treeRendering) { treeQueued = true; return; }
  treeRendering = true;
  const tree = $('#tree');
  tree.replaceChildren();

  // Dropping anywhere on the tree imports into the default folder.
  tree.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  tree.addEventListener('drop', async (e) => {
    e.preventDefault();
    await importDroppedFiles(e.dataTransfer, `${ROOT}/it`);
  });

  const walk = async (dir, depth) => {
    const kids = (await state.vfs.list(dir))
      .sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'dir' ? -1 : 1));

    for (const node of kids) {
      const row = document.createElement('div');
      row.className = 'tree-row';
      row.style.paddingLeft = `${6 + depth * 14}px`;
      row.dataset.path = node.path;
      row.setAttribute('role', 'treeitem');

      const isOpen = state.expanded.has(node.path);
      const chev = node.kind === 'dir'
        ? `<span class="chev${isOpen ? ' open' : ''}">▶</span>`
        : '<span class="twisty"></span>';

      row.innerHTML = `${chev}${iconFor(node)}<span class="label">${escapeHtml(node.name)}</span>`;
      if (node.path === state.active) row.classList.add('selected');

      row.addEventListener('click', async () => {
        selectTreeNode(node.path);
        if (node.kind === 'dir') {
          if (state.expanded.has(node.path)) state.expanded.delete(node.path);
          else state.expanded.add(node.path);
          await renderTree();
        } else {
          await openFile(node.path);
        }
      });

      row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        openTreeMenu(e.clientX, e.clientY, node);
      });

      if (node.kind === 'file') {
        // Drag a file out to the desktop, or copy its path.
        row.draggable = true;
        row.addEventListener('dragstart', (e) => {
          e.dataTransfer.setData('text/plain', node.path);
          e.dataTransfer.effectAllowed = 'copy';
        });
      } else {
        // Drop files onto a folder to import them there.
        row.addEventListener('dragover', (e) => { e.preventDefault(); row.classList.add('drop-target'); });
        row.addEventListener('dragleave', () => row.classList.remove('drop-target'));
        row.addEventListener('drop', async (e) => {
          e.preventDefault();
          row.classList.remove('drop-target');
          await importDroppedFiles(e.dataTransfer, node.path);
        });
      }

      tree.append(row);
      if (node.kind === 'dir' && isOpen) await walk(node.path, depth + 1);
    }
  };

  // Render the seeded project folder as a section header, then its contents.
  const header = document.createElement('div');
  header.className = 'tree-row';
  header.style.paddingLeft = '6px';
  header.style.fontWeight = '600';
  header.dataset.path = `${ROOT}/it`;
  header.innerHTML = `<span class="twisty"></span>
      <svg class="ico" viewBox="0 0 16 16" fill="#d8a44a"><path d="M1 3.5A1.5 1.5 0 012.5 2h3.3l1.6 1.8h6.1A1.5 1.5 0 0115 5.3v7.2a1.5 1.5 0 01-1.5 1.5h-11A1.5 1.5 0 011 12.5v-9z"/></svg>
      <span class="label">it</span>`;
  header.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    openTreeMenu(e.clientX, e.clientY, { path: `${ROOT}/it`, name: 'it', kind: 'dir' });
  });
  header.addEventListener('dragover', (e) => { e.preventDefault(); header.classList.add('drop-target'); });
  header.addEventListener('dragleave', () => header.classList.remove('drop-target'));
  header.addEventListener('drop', async (e) => {
    e.preventDefault();
    header.classList.remove('drop-target');
    await importDroppedFiles(e.dataTransfer, `${ROOT}/it`);
  });
  tree.append(header);
  await walk(`${ROOT}/it`, 1);

  // Anything outside ~/it still needs to be reachable.
  const others = (await state.vfs.list(ROOT)).filter((n) => n.name !== 'it');
  for (const node of others.sort((a, b) => a.name.localeCompare(b.name))) {
    const row = document.createElement('div');
    row.className = 'tree-row' + (node.path === state.active ? ' selected' : '');
    row.style.paddingLeft = '20px';
    row.dataset.path = node.path;
    row.innerHTML = `<span class="twisty"></span>${iconFor(node)}<span class="label">${escapeHtml(node.name)}</span>`;
    row.addEventListener('click', () => {
      selectTreeNode(node.path);
      if (node.kind === 'dir') { state.expanded.add(node.path); renderTree(); }
      else openFile(node.path);
    });
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      openTreeMenu(e.clientX, e.clientY, node);
    });
    tree.append(row);
  }

  treeRendering = false;
  if (treeQueued) { treeQueued = false; await renderTree(); }
}

// ------------------------------------------------------------ file operations

/** Move every piece of in-memory state from one path (or subtree) to another. */
function remapPath(from, to, isDir) {
  const map = (p) => {
    if (p === from) return to;
    if (isDir && p.startsWith(from + '/')) return to + p.slice(from.length);
    return p;
  };
  state.openFiles = state.openFiles.map(map);
  const dirty = new Map();
  for (const [k, v] of state.dirty) dirty.set(map(k), v);
  state.dirty = dirty;
  const saved = new Map();
  for (const [k, v] of state.saved) saved.set(map(k), v);
  state.saved = saved;
  const expanded = new Set();
  for (const p of state.expanded) expanded.add(map(p));
  state.expanded = expanded;
  if (state.active) state.active = map(state.active);
  if (state.selectedPath) state.selectedPath = map(state.selectedPath);
}

function selectTreeNode(path) {
  state.selectedPath = path;
  $$('#tree .tree-row').forEach((r) => r.classList.toggle('selected', r.dataset.path === path));
}

async function renameNode(path) {
  const node = await state.vfs.get(path);
  if (!node) return;
  const isDir = node.kind === 'dir';
  modal({
    title: `Rename ${isDir ? 'Folder' : 'File'}`,
    label: `New name for ${node.name}`,
    value: node.name,
    confirmText: 'Rename',
    onConfirm: async (name) => {
      if (name === node.name) return;
      if (name.includes('/')) { toast('Name cannot contain "/"'); return; }
      const target = joinPath(dirname(path), name);
      try {
        if (await state.vfs.exists(target)) { toast('That name is already taken'); return; }
        await state.vfs.rename(path, target);
      } catch (err) {
        toast(err.message || 'Rename failed');
        return;
      }
      remapPath(path, target, isDir);
      await renderTree();
      if (state.active === target) { renderTabs(); renderCrumbs(target); }
      toast(`Renamed to ${name}`);
    },
  });
}

async function deleteNode(path) {
  const node = await state.vfs.get(path);
  if (!node) return;
  const isDir = node.kind === 'dir';
  const kids = isDir ? (await state.vfs.list(path)).length : 0;
  const ok = await confirmModal({
    title: `Delete ${isDir ? 'Folder' : 'File'}`,
    message: isDir
      ? `${node.name} and everything inside it (${kids} item${kids === 1 ? '' : 's'}) will be permanently removed.`
      : `${node.name} will be permanently removed from the project.`,
  });
  if (!ok) return;

  const gone = (p) => p === path || p.startsWith(path + '/');
  try {
    await state.vfs.remove(path, true);
  } catch (err) {
    toast(err.message || 'Delete failed');
    return;
  }
  for (const p of [...state.openFiles]) {
    if (!gone(p)) continue;
    state.openFiles = state.openFiles.filter((x) => x !== p);
    state.dirty.delete(p);
    state.saved.delete(p);
  }
  if (state.active && gone(state.active)) {
    state.active = state.openFiles.at(-1) ?? null;
    if (state.active) await setActive(state.active);
    else showEmptyEditor();
  }
  if (state.selectedPath && gone(state.selectedPath)) state.selectedPath = null;
  renderTabs();
  await renderTree();
  persistSession();
  toast(`Deleted ${node.name}`);
}

async function duplicateNode(path) {
  const node = await state.vfs.get(path);
  if (!node) return;
  if (node.kind === 'dir') { toast('Folders cannot be duplicated'); return; }
  const dir = dirname(path);
  const base = basename(path);
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const ext = dot > 0 ? base.slice(dot) : '';
  let name = `${stem} copy${ext}`;
  let n = 2;
  while (await state.vfs.exists(joinPath(dir, name))) name = `${stem} copy ${n++}${ext}`;
  const target = joinPath(dir, name);
  await state.vfs.writeFile(target, node.content ?? '');
  await renderTree();
  await openFile(target);
  toast(`Duplicated as ${name}`);
}

// ---------------------------------------------------------------- tree menu

function closeTreeMenu() {
  document.getElementById('tree-menu')?.remove();
}

function openTreeMenu(x, y, node) {
  closeTreeMenu();
  selectTreeNode(node.path);
  const isDir = node.kind === 'dir';

  const menu = document.createElement('div');
  menu.className = 'ctxmenu';
  menu.id = 'tree-menu';
  menu.setAttribute('role', 'menu');

  const add = (label, hint, fn, { danger = false, disabled = false } = {}) => {
    const item = document.createElement('button');
    item.className = 'ctxmenu__item' + (danger ? ' is-danger' : '');
    item.setAttribute('role', 'menuitem');
    item.disabled = disabled;
    item.innerHTML = `<span>${escapeHtml(label)}</span>${hint ? `<kbd>${escapeHtml(hint)}</kbd>` : ''}`;
    item.addEventListener('click', async () => { closeTreeMenu(); await fn(); });
    menu.append(item);
  };

  if (!isDir) add('Open', 'Enter', () => openFile(node.path));
  if (!isDir) add('Local History…', '', () => { state.selectedPath = node.path; return showHistoryFor(node.path); });
  add('Rename…', 'F2', () => renameNode(node.path));
  if (!isDir) add('Download', '', () => downloadNode(node.path));
  if (!isDir) add('Share Link', '', () => handleAction('share', {}));
  if (!isDir) add('Export HTML', '', () => handleAction('export-html', {}));
  if (!isDir) add('Duplicate', '', () => duplicateNode(node.path));
  if (isDir) {
    add('New File…', '', () => handleAction('new-file', { targetDir: node.path }));
    add('New Folder…', '', () => handleAction('new-folder', { targetDir: node.path }));
  }
  const sep = document.createElement('div');
  sep.className = 'ctxmenu__sep';
  menu.append(sep);
  add('Delete', 'Del', () => deleteNode(node.path), { danger: true });

  document.body.append(menu);
  // Clamp to the viewport so the menu never hangs off the edge.
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(x, window.innerWidth - r.width - 8)}px`;
  menu.style.top = `${Math.min(y, window.innerHeight - r.height - 8)}px`;
  menu.querySelector('.ctxmenu__item')?.focus();
}

// ---------------------------------------------------------------- tabs + editor

function renderTabs() {
  const tabs = $('#tabs');
  tabs.replaceChildren();
  for (const path of state.openFiles) {
    const name = basename(path);
    const tab = document.createElement('div');
    tab.className = 'tab' + (path === state.active ? ' active' : '');
    tab.setAttribute('role', 'tab');
    const dirty = state.dirty.has(path);
    tab.innerHTML = `<svg class="tab__ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M4 1.5h5L12.5 5v9.5h-8.5z"/><path d="M9 1.5V5h3.5"/></svg>
      <span class="tab__name">${escapeHtml(name)}</span>
      ${dirty ? '<span class="tab__dot"></span>' : ''}
      <button class="tab__close" aria-label="Close ${escapeHtml(name)}">✕</button>`;

    tab.addEventListener('click', (e) => {
      if (e.target.closest('.tab__close')) { e.stopPropagation(); closeFile(path); return; }
      setActive(path);
    });
    tabs.append(tab);
  }
}

/** Breadcrumb in the status bar: Drive › folder › file. */
function renderCrumbs(path) {
  const el = $('#status-file');
  if (!path) { el.textContent = 'No file'; return; }
  const dirty = state.dirty.has(path) ? ' •' : '';
  const parts = path.replace(ROOT, '').split('/').filter(Boolean);
  el.textContent = '';
  parts.forEach((p, i) => {
    const seg = document.createElement('span');
    seg.className = 'crumbs__seg';
    seg.textContent = i === parts.length - 1 ? p + dirty : p;
    el.append(seg);
  });
}

async function openFile(path) {
  if (!state.openFiles.includes(path)) {
    state.openFiles.push(path);
    const node = await state.vfs.get(path);
    state.saved.set(path, node?.content ?? '');
  }
  setActive(path);
  await renderTree();
}

async function setActive(path) {
  state.active = path;
  renderTabs();

  const host = $('#editor-host');
  host.querySelector('.empty-editor')?.remove();

  if (!state.editor) {
    state.editor = new CodeEditor(host);
    // Drop a stale bar from a previous editor instance, if any.
    $('#editor-card').querySelectorAll('.findbar').forEach((n) => n.remove());
    state.find = new FindBar(state.editor, $('#editor-card'));
    state.editor.onChange = (text) => {
      if (!state.active) return;
      if (text !== state.saved.get(state.active)) state.dirty.set(state.active, text);
      else state.dirty.delete(state.active);
      renderTabs();
      updateStatus();
      persistDrafts();

      // Live syntax markers while typing (debounced).
      clearTimeout(state.checkTimer);
      if (!state.active.endsWith('.it')) return;
      state.checkTimer = setTimeout(() => {
        if (!state.editor) return;
        const src = state.editor.getValue();
        const res = state.runner.check(src);
        state.editor.setFaults(res.ok ? [] : res.errors.map((e) => e.line));
        const okMark = $('#editor-ok');
        if (okMark) okMark.hidden = !res.ok;
        // Errors are authoritative; warnings only when the file parses.
        if (!res.ok) renderProblems(res.errors.map((e) => ({ ...e, severity: 'error' })));
        else renderProblems(lint(src).map((w) => ({ ...w, line: w.line || null })));
      }, 450);
    };
    state.editor.onCursor = (line, col) => {
      $('#status-pos').textContent = `Ln ${line}, Col ${col}`;
      // Signature help: show the manual's signature for the keyword that
      // starts this statement (or the word under the caret).
      const sig = $('#status-sig');
      if (sig) {
        const text = state.editor.getValue().split('\n')[line - 1] ?? '';
        const before = text.slice(0, col - 1);
        const under = state.editor.wordAtCursor?.()?.word;
        const lead = (/^\s*([A-Za-z]+)/.exec(before) ?? [])[1];
        const entry = lookupKeyword(under) ?? lookupKeyword(lead);
        sig.textContent = entry?.signature ? `${entry.name}: ${entry.signature}` : '';
        sig.title = entry ? `${entry.name} ${entry.title}` : '';
      }
    };
    state.editor.onSave = () => saveActive();
    state.editor.onSaveAll = () => handleAction('save-all', {});
    state.editor.onToggleBreakpoint = (line) => toggleBreakpoint(line);

    // Hover docs straight from the embedded manual.
    let hoverTimer = 0;
    const pane = state.editor.textarea;
    pane.addEventListener('mouseleave', () => { clearTimeout(hoverTimer); state.editor.hideHover(); });
    pane.addEventListener('mousemove', (e) => {
      if (e.buttons) { clearTimeout(hoverTimer); state.editor.hideHover(); return; }
      const hit = state.editor.wordAtPoint(e.clientX, e.clientY);
      if (!hit || hit.word === state._hoverWord) return;
      clearTimeout(hoverTimer);
      state.editor.hideHover();
      state._hoverWord = hit?.word ?? '';
      if (!hit) return;
      hoverTimer = setTimeout(() => {
        const doc = lookupKeyword(hit.word);
        if (doc) state.editor.showHover(doc, e.clientX, e.clientY);
      }, 380);
    });

    // Context-aware completion: slots, MARKs and filenames alongside keywords.
    state.editor.onBeforeComplete = () => state.editor.setContextItems(completionContext());
  }

  const text = state.dirty.has(path) ? state.dirty.get(path) : (await state.vfs.get(path))?.content ?? '';
  state.editor.setValue(text);
  state.editor.setFaults([]);
  state.editor.setBreakpoints(state.breakpoints.get(path) ?? []);
  state.editor.setDebugLine(0);
  state.editor.focus();
  renderCrumbs(path);
  updateStatus();
  await renderTree();
}

function showEmptyEditor() {
  state.active = null;
  $('#editor-host').innerHTML = `<div class="empty-editor">
    <div>No file open</div>
    <div style="font-size:12px;color:var(--fg-dim)">Pick a file in the project tree, or press Ctrl+Alt+Ins</div></div>`;
  state.editor = null;
  renderCrumbs(null);
  renderTabs();
  setRunState('');
}

async function closeFile(path) {
  if (state.dirty.has(path)) {
    const ok = await confirmModal({
      title: 'Discard changes?',
      message: `${basename(path)} has unsaved changes. Closing the tab will throw them away.`,
      confirmText: 'Discard',
      danger: true,
    });
    if (!ok) return;
  }
  state.openFiles = state.openFiles.filter((p) => p !== path);
  state.dirty.delete(path);
  state.saved.delete(path);
  if (state.active === path) {
    state.active = state.openFiles.at(-1) ?? null;
    if (state.active) setActive(state.active);
    else showEmptyEditor();
  }
  renderTabs();
  renderTree();
  persistDrafts(true);
  persistSession();
}

async function saveActive() {
  if (!state.active) return;
  if (!state.dirty.has(state.active)) { toast('Nothing to save'); return; }
  const text = state.dirty.get(state.active);
  await state.vfs.writeFile(state.active, text);
  await historySnapshot(state.active, text);
  state.saved.set(state.active, text);
  state.dirty.delete(state.active);
  renderTabs();
  updateStatus();
  persistDrafts(true);
  toast(`Saved ${basename(state.active)}`);
}

/** F1: the manual entry for the word under the caret, as a hover card. */
function showDocAtCursor() {
  const word = state.editor?.wordAtCursor?.();
  if (!word) { toast('Put the caret on a keyword'); return; }
  const doc = lookupKeyword(word);
  if (!doc) { toast(`No manual entry for ${word}`); return; }
  const r = state.editor.textarea.getBoundingClientRect();
  state.editor.showHover(doc, r.left + 40, r.top + 30);
}

// --- local history -----------------------------------------------------------
// Snapshots of every save, kept in IndexedDB, so an overwrite can be undone
// even after the tab (and its undo stack) is gone.

const HISTORY_LIMIT = 40;

async function historySnapshot(path, content) {
  const all = (await state.vfs.getMeta('history')) ?? {};
  const entries = all[path] ?? [];
  if (entries.length && entries[entries.length - 1].content === content) return;
  entries.push({ at: Date.now(), content });
  // Keep the newest HISTORY_LIMIT per file.
  all[path] = entries.slice(-HISTORY_LIMIT);
  await state.vfs.setMeta('history', all);
}

async function historyFor(path) {
  const all = (await state.vfs.getMeta('history')) ?? {};
  return [...(all[path] ?? [])].reverse();
}

async function showHistory() {
  if (!state.active) { toast('Open a file first'); return; }
  return showHistoryFor(state.active);
}

async function showHistoryFor(path) {
  if (!path) return;
  const entries = await historyFor(path);
  if (!entries.length) { toast('No saved history for this file yet'); return; }
  const items = entries.map((e, i) => ({
    label: `${new Date(e.at).toLocaleString()}  ·  ${e.content.split('\n').length} lines`,
    detail: e.content.trim().split('\n')[0].slice(0, 60) || '(empty)',
    value: i,
  }));
  const pick = await pickerModal({
    title: `Local History — ${basename(path)}`,
    items,
    empty: 'No history',
  });
  if (pick == null) return;
  const chosen = entries[pick.value];
  const isOpen = state.active === path;
  const current = isOpen ? (state.editor?.getValue() ?? '') : ((await state.vfs.get(path))?.content ?? '');
  if (chosen.content === current) { toast('That is the current content'); return; }

  if (!isOpen) await openFile(path);
  // Restore into the buffer as an unsaved edit so it can be reviewed first.
  state.editor?.setValue(chosen.content);
  state.dirty.set(path, chosen.content);
  persistDrafts();
  renderTabs();
  updateStatus();
  toast(`Restored ${new Date(chosen.at).toLocaleTimeString()} version (unsaved)`);
}

async function downloadNode(path) {
  const node = await state.vfs.get(path);
  if (!node) return;
  const blob = new Blob([node.content ?? ''], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = basename(path);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast(`Downloaded ${basename(path)}`);
}

// --- debugger ----------------------------------------------------------------

function toggleBreakpoint(line) {
  const path = state.active;
  if (!path) return;
  const set = state.breakpoints.get(path) ?? new Set();
  if (set.has(line)) set.delete(line);
  else set.add(line);
  if (set.size) state.breakpoints.set(path, set);
  else state.breakpoints.delete(path);
  state.editor?.setBreakpoints(set);
}

function fmtSlot(v) {
  return v < 0 ? `M ${Math.abs(v)}` : String(v);
}

function renderDebugPause({ line, reason, steps, slots }) {
  const where = $('#dbg-where');
  if (where) {
    where.textContent = `Paused at line ${line} · ${reason} · step ${steps}`;
    where.classList.add('is-paused');
  }
  state.editor?.setDebugLine(line);
  state.editor?.goToLine(line);

  const box = $('#dbg-slots');
  if (!box) return;
  box.replaceChildren();
  const entries = [...slots.entries()].sort((a, b) => a[0] - b[0]);
  if (!entries.length) {
    box.innerHTML = '<div class="dbg__empty">No slots assigned yet</div>';
    return;
  }
  for (const [slot, value] of entries) {
    const row = document.createElement('div');
    const changed = state.debugLast.has(slot) && state.debugLast.get(slot) !== value;
    row.className = 'dbg__slot' + (changed ? ' is-changed' : '');
    row.innerHTML = `<span class="dbg__key">IT${slot}</span>
      <span class="dbg__val">${escapeHtml(fmtSlot(value))}</span>`;
    box.append(row);
  }
  state.debugLast = new Map(slots);
}

function clearDebugView(label = 'Not debugging — click a line number to set a breakpoint') {
  const where = $('#dbg-where');
  if (where) { where.textContent = label; where.classList.remove('is-paused'); }
  state.editor?.setDebugLine(0);
  state.debugLast = new Map();
}



async function goToLinePrompt() {
  if (!state.active) { toast('Open a file first'); return; }
  const v = await modal({
    title: 'Go to Line',
    label: `Line number (1–${state.editor?.getValue().split('\n').length ?? 1})`,
    value: '',
    confirmText: 'Go',
  });
  if (!v) return;
  const n = parseInt(v, 10);
  if (!Number.isFinite(n)) { toast('Not a line number'); return; }
  const line = state.editor.goToLine(n);
  toast(`Line ${line}`);
}

async function allFilePaths() {
  const out = [];
  const walk = async (dir) => {
    for (const node of await state.vfs.list(dir)) {
      if (node.kind === 'dir') await walk(node.path);
      else out.push(node.path);
    }
  };
  await walk(ROOT);
  return out.sort();
}

async function goToFilePrompt() {
  const paths = await allFilePaths();
  const pick = await pickerModal({
    title: 'Go to File',
    items: paths.map((p) => ({ label: basename(p), detail: p.replace(ROOT, '~'), value: p })),
    empty: 'No files in this project',
  });
  if (pick) await openFile(pick.value);
}

/** Grep every file in the project and list the hits in the Problems pane. */
async function projectSearch() {
  const q = await modal({
    title: 'Find in Project',
    label: 'Text to search for',
    value: '',
    confirmText: 'Search',
  });
  if (!q) return;

  const results = [];
  const needle = q.toLowerCase();
  for (const path of await allFilePaths()) {
    const node = await state.vfs.get(path);
    const text = node?.content ?? '';
    if (!text.toLowerCase().includes(needle)) continue;
    text.split('\n').forEach((line, i) => {
      if (line.toLowerCase().includes(needle)) {
        results.push({ path, line: i + 1, message: line.trim().slice(0, 140) || '(blank)' });
      }
    });
  }

  renderProblems(results.map((r) => ({
    ...r,
    message: `${basename(r.path)}: ${r.message}`,
  })));
  showToolWindow('problems');
  toast(results.length
    ? `${results.length} match${results.length === 1 ? '' : 'es'} for “${q}”`
    : `No matches for “${q}”`);
}


// Unsaved buffers live in memory only, so a reload used to destroy them.
// Drafts are mirrored into IndexedDB meta and restored on boot.

function persistDrafts(immediate = false) {
  clearTimeout(state.draftTimer);
  const write = async () => {
    if (!state.vfs) return;
    try {
      await state.vfs.setMeta('drafts', Object.fromEntries(state.dirty));
    } catch { /* storage full or blocked: drafts are best-effort */ }
  };
  if (immediate) write();
  else state.draftTimer = setTimeout(write, 400);
}

async function persistSession() {
  if (!state.vfs) return;
  try {
    await state.vfs.setMeta('session', {
      open: state.openFiles,
      active: state.active,
      expanded: [...state.expanded],
    });
  } catch { /* best-effort */ }
}

function updateStatus() {
  renderCrumbs(state.active);
}

// ---------------------------------------------------------------- toolbar state

function setRunState(kind) {
  const runBtn = $('.tab-btn[data-action="run"]');
  const stopBtn = $('.tab-btn[data-action="stop"]');
  const label = $('#status-run');
  if (runBtn) runBtn.disabled = kind === 'running';
  if (stopBtn) stopBtn.disabled = kind !== 'running';
  if (!label) return;
  if (kind === 'running') label.innerHTML = '<span class="dot-run"></span>Running';
  else if (kind === 'done') label.textContent = '● Finished';
  else if (kind === 'failed') label.textContent = '● Failed';
  else if (kind === 'stopped') label.textContent = '■ Stopped';
  else label.textContent = '';
}

// ---------------------------------------------------------------- boot

async function boot() {
  state.vfs = await VFS.open();
  await seedIfEmpty(state.vfs, SEED_FILES);
  await state.vfs.mkdir(ROOT, true);
  await state.vfs.mkdir(`${ROOT}/it`, true);

  state.expanded.add(`${ROOT}/it`);

  // One-time top-up of new starter files, so an existing project gains them.
  const seedVersion = await state.vfs.getMeta('seedVersion', 1);
  if (seedVersion < SEED_VERSION) {
    for (const [name, content] of Object.entries(SEED_FILES)) {
      const path = `${ROOT}/it/${name}`;
      if (content != null && !(await state.vfs.exists(path))) await state.vfs.writeFile(path, content);
    }
    await state.vfs.setMeta('seedVersion', SEED_VERSION);
  }

  const consolePane = new ConsolePane($('#console'));
  const previewPane = new PreviewPane($('#preview'));

  const runner = new Runner({
    consolePane,
    previewPane,
    onState: setRunState,
    onSlots: (slots) => { $('#status-slots').textContent = `Slots: ${slots.size}`; },
    onProblems: (list) => {
      renderProblems(list);
      // Squiggle + gutter dot on the offending lines.
      state.editor?.setFaults(list.map((p) => p.line).filter(Boolean));
    },
    onOpenPreview: () => showToolWindow('preview'),
  });

  state.runner = runner;
  state.previewPane = previewPane;
  state.consolePane = consolePane;

  runner.onDebugPause = renderDebugPause;
  runner.onDebugResume = () => { state.editor?.setDebugLine(0); };

  const terminal = new TerminalPane($('#terminal'), {
    vfs: state.vfs,
    onOpenFile: (p) => openFile(p),
    // `it program.it` runs a program from the terminal into the Console.
    onRun: async (path) => {
      const node = await state.vfs.get(path);
      if (!node || node.kind !== 'file') return `it: ${path}: no such file`;
      await openFile(path);
      await setActive(path);
      showToolWindow('console');
      clearDebugView();
      await runner.run(node.content, basename(path));
      if (previewPaneHasWindows()) showToolWindow('preview');
      return '';
    },
  });
  terminal.focus();

  // --- tool window switching (tabs and the left rail share data-tw) ---
  $$('.tw-tab, .rail__btn[data-tw]').forEach((btn) => {
    btn.addEventListener('click', () => showToolWindow(btn.dataset.tw));
  });

  await renderTree();

  // --- restore the previous session (open tabs, caret, unsaved drafts) ---
  const drafts = (await state.vfs.getMeta('drafts')) ?? {};
  const session = await state.vfs.getMeta('session');
  if (session?.expanded?.length) {
    state.expanded = new Set(session.expanded);
    await renderTree();
  }
  const wanted = [];
  for (const p of session?.open ?? []) {
    if (await state.vfs.exists(p)) wanted.push(p);
  }
  for (const [p, text] of Object.entries(drafts)) {
    if (await state.vfs.exists(p)) state.dirty.set(p, text);
  }
  if (wanted.length) {
    for (const p of wanted) await openFile(p);
    const active = wanted.includes(session?.active) ? session.active : wanted[0];
    await setActive(active);
    if ([...state.dirty.keys()].length) {
      toast(`Restored ${state.dirty.size} unsaved file${state.dirty.size === 1 ? '' : 's'}`);
    }
  } else {
    await openFile(`${ROOT}/it/program1.it`);
  }
  // A #... hash carries a whole program; it wins over the restored session.
  await loadSharedProgram();
  terminal.focus();

  // --- actions ---
  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    await handleAction(action, { consolePane, runner }, e);
  });

  // --- menus ---
  $$('[data-menu]').forEach((menu) => {
    menu.addEventListener('click', (e) => {
      if (e.target.closest('.menu-entry')) return;
      const open = menu.getAttribute('aria-expanded') === 'true';
      $$('[data-menu]').forEach((m) => m.setAttribute('aria-expanded', 'false'));
      menu.setAttribute('aria-expanded', open ? 'false' : 'true');
    });
    menu.addEventListener('mouseenter', () => {
      if ($$('[data-menu]').some((m) => m.getAttribute('aria-expanded') === 'true')) {
        $$('[data-menu]').forEach((m) => m.setAttribute('aria-expanded', 'false'));
        menu.setAttribute('aria-expanded', 'true');
      }
    });
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('[data-menu]')) {
      $$('[data-menu]').forEach((m) => m.setAttribute('aria-expanded', 'false'));
    }
    if (!e.target.closest('#tree-menu')) closeTreeMenu();
  });

  // --- keyboard shortcuts ---
  document.addEventListener('keydown', async (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key === 'Enter') {
      e.preventDefault();
      handleAction('run', { runner }, e);
    } else if (mod && e.key === 'F2') {
      e.preventDefault();
      handleAction('stop', { runner, consolePane });
    } else if (mod && e.key === 'F9') {
      e.preventDefault();
      handleAction('check', { runner });
    } else if (mod && e.altKey && e.key === 'Insert') {
      e.preventDefault();
      handleAction('new-file', {});
    } else if (mod && e.shiftKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      handleAction('save-all', {});
    } else if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveActive();
    } else if (mod && e.key.toLowerCase() === 'w') {
      e.preventDefault();
      if (state.active) closeFile(state.active);
    } else if (mod && e.shiftKey && e.key.toLowerCase() === 'm') {
      e.preventDefault();
      toggleMaximizeToolWindow();
    } else if (mod && e.key === '`') {
      e.preventDefault();
      handleAction('toggle-toolwindow', {});
    } else if (e.key === 'F5') {
      e.preventDefault();
      if (runner.isPaused) handleAction('dbg-continue', {});
      else handleAction('dbg-run', {});
    } else if (e.key === 'F10') {
      e.preventDefault();
      handleAction('dbg-step', {});
    } else if (e.key === 'F11') {
      e.preventDefault();
      handleAction(e.ctrlKey || e.metaKey ? 'dbg-profile' : 'dbg-step-back', {});
    } else if (e.shiftKey && e.key === 'F5') {
      e.preventDefault();
      handleAction('dbg-stop', {});
    } else if (e.key === 'F2' && !mod && state.selectedPath) {
      e.preventDefault();
      renameNode(state.selectedPath);
    } else if ((e.key === 'Delete' || e.key === 'Backspace')
      && state.selectedPath && !e.target.closest('input, textarea')) {
      e.preventDefault();
      deleteNode(state.selectedPath);
    } else if (e.key === 'F1' && state.editor) {
      e.preventDefault();
      showDocAtCursor();
    } else if (e.key === 'Escape') {
      closeTreeMenu();
      state.editor?.hideHover();
    } else if (mod && !e.shiftKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      state.find?.open({ replace: false });
    } else if (mod && e.key.toLowerCase() === 'h') {
      e.preventDefault();
      state.find?.open({ replace: true });
    } else if (mod && e.key.toLowerCase() === 'g') {
      e.preventDefault();
      goToLinePrompt();
    } else if (mod && e.shiftKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      await projectSearch();
    } else if (mod && e.shiftKey && e.key.toLowerCase() === 'n') {
      e.preventDefault();
      await goToFilePrompt();
    } else if (mod && e.shiftKey && e.key.toLowerCase() === 'i') {
      e.preventDefault();
      handleAction('format', {});
    }
  });

  // Unsaved work is mirrored to IndexedDB, but a reload still loses the undo
  // history, so make the browser ask first.
  window.addEventListener('beforeunload', (e) => {
    if (state.dirty.size === 0) return;
    persistDrafts(true);
    e.preventDefault();
    e.returnValue = '';
  });

  // --- splitters ---
  setupSplitter($('#split-sidebar'), 'v', (dx) => {
    const cur = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--sidebar-w'), 10) || 230;
    const next = Math.max(130, Math.min(520, cur + dx));
    document.documentElement.style.setProperty('--sidebar-w', `${next}px`);
    state.vfs.setMeta('sidebarW', next);
  });

  setupSplitter($('#split-tool'), 'h', (dy) => {
    const tw = $('#toolwindow');
    const cur = tw.getBoundingClientRect().height;
    const next = Math.max(90, Math.min(window.innerHeight - 240, cur - dy));
    document.documentElement.style.setProperty('--tool-h', `${next}px`);
    state.vfs.setMeta('toolH', next);
  });

  const savedSidebar = await state.vfs.getMeta('sidebarW');
  if (savedSidebar) document.documentElement.style.setProperty('--sidebar-w', `${savedSidebar}px`);
  const savedTool = await state.vfs.getMeta('toolH');
  if (savedTool) document.documentElement.style.setProperty('--tool-h', `${savedTool}px`);

  const theme = await state.vfs.getMeta('theme');
  if (theme) document.documentElement.dataset.theme = theme;

  // Report readiness for tests and for the preview.
  document.body.dataset.ready = '1';
}

function setupSplitter(el, axis, onDelta) {
  if (!el) return;
  let dragging = false;
  let start = 0;
  el.addEventListener('mousedown', (e) => {
    dragging = true;
    start = axis === 'v' ? e.clientX : e.clientY;
    el.classList.add('dragging');
    document.body.style.userSelect = 'none';
    e.preventDefault();
  });
  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const now = axis === 'v' ? e.clientX : e.clientY;
    const delta = now - start;
    start = now;
    onDelta(delta);
  });
  window.addEventListener('mouseup', () => {
    dragging = false;
    el.classList.remove('dragging');
    document.body.style.userSelect = '';
  });
}

function showToolWindow(name) {
  $$('.tw-tab').forEach((b) => {
    const on = b.dataset.tw === name;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  $$('.rail__btn[data-tw]').forEach((b) => b.classList.toggle('active', b.dataset.tw === name));
  $$('.tw-panel').forEach((p) => {
    const on = p.id === `panel-${name}`;
    p.classList.toggle('active', on);
    // Hidden panels are inert, so their inputs are not reachable by Tab.
    if (on) p.removeAttribute('inert');
    else p.setAttribute('inert', '');
  });
  $('#toolwindow').style.display = '';
  $('#split-tool').style.display = '';
  document.documentElement.style.removeProperty('--tool-h-collapsed');
  if (name === 'history') renderHistoryPanel();
  // A compact window is the point of a phone layout, so the same click
  // keeps the tool pane usable instead of squeezing the editor to nothing.
  if (state.compact) document.documentElement.style.setProperty('--tool-h', '46vh');
}

/** The History tool window: every saved snapshot of the active file. */
async function renderHistoryPanel() {
  const list = $('#hist-list');
  const file = $('#hist-file');
  if (!list) return;
  file.textContent = state.active ? basename(state.active) : 'No file';
  list.replaceChildren();
  if (!state.active) {
    list.innerHTML = '<div class="hist__empty">Open a file to see its history</div>';
    return;
  }
  const entries = await historyFor(state.active);
  if (!entries.length) {
    list.innerHTML = '<div class="hist__empty">No snapshots yet — they are taken on every save</div>';
    return;
  }
  for (const e of entries) {
    const row = document.createElement('button');
    row.className = 'hist__item';
    const when = document.createElement('span');
    when.className = 'hist__when';
    when.textContent = new Date(e.at).toLocaleString();
    const what = document.createElement('span');
    what.className = 'hist__what';
    what.textContent = `${e.content.split('\n').length} lines · ${e.content.trim().split('\n')[0].slice(0, 48) || '(empty)'}`;
    row.append(when, what);
    row.addEventListener('click', async () => {
      state.editor?.setValue(e.content);
      state.dirty.set(state.active, e.content);
      persistDrafts();
      renderTabs();
      updateStatus();
      toast(`Restored ${new Date(e.at).toLocaleTimeString()} version (unsaved)`);
    });
    list.append(row);
  }
}

/** Maximize / restore the tool window so a pane fills the whole work area. */
function toggleMaximizeToolWindow(force) {
  const app = $('#app');
  const on = force ?? !app.classList.contains('tw-maximized');
  app.classList.toggle('tw-maximized', on);
  $('#tw-max').title = on ? 'Restore (Ctrl+Shift+M)' : 'Maximize (Ctrl+Shift+M)';
  $('#tw-max').setAttribute('aria-pressed', String(on));
  if (on) {
    $('#toolwindow').style.display = '';
    document.documentElement.style.removeProperty('--tool-h-collapsed');
  }
  // The preview canvas sizes itself from its container.
  requestAnimationFrame(() => state.previewPane?.growCanvas?.());
  return on;
}

function renderProblems(list) {
  const box = $('#problems');
  const badge = $('#problems-badge');
  box.replaceChildren();
  if (!list.length) {
    box.innerHTML = '<div style="padding:10px 12px;color:var(--fg-dim)">No problems in the current file</div>';
    // The badge lives on the rail now, so drive it with [hidden].
    badge.hidden = true;
    return;
  }
  badge.hidden = false;
  badge.textContent = String(list.length);
  for (const p of list) {
    const row = document.createElement('div');
    row.className = `problem${p.severity ? ` problem--${p.severity}` : ''}`;
    const where = p.path ? `${basename(p.path)}:${p.line ?? '-'}` : (p.line ?? '-');
    const ico = p.severity === 'hint' ? '○' : p.severity === 'warn' ? '▲' : '●';
    row.innerHTML = `<span class="problem__ico">${ico}</span>
      <span class="problem__line">${escapeHtml(String(where))}</span>
      <span class="problem__msg">${escapeHtml(p.message)}</span>`;
    row.addEventListener('click', async () => {
      if (!p.line) return;
      if (p.path && p.path !== state.active) await openFile(p.path);
      state.editor?.goToLine(p.line);
    });
    box.append(row);
  }
}

// ---------------------------------------------------------------- actions

async function handleAction(action, ctx = {}, e = null) {
  // Contexts are optional: menu/toolbar clicks pass one, but the same actions
  // are reachable from the terminal and from script, so resolve lazily.
  const consolePane = ctx.consolePane ?? state.consolePane;
  const runner = ctx.runner ?? state.runner;
  switch (action) {
    case 'save':
      await saveActive();
      break;

    case 'share': {
      if (!state.active) { toast('Open a file first'); break; }
      const src = state.editor?.getValue() ?? '';
      const url = shareUrl(state.active, src);
      // The URL can be huge, so prefer the clipboard and echo the length.
      try { await navigator.clipboard.writeText(url); toast(`Link copied (${url.length} chars)`); }
      catch { modal({ title: 'Share Link', label: 'Copy this URL', value: url, confirmText: 'Close', onConfirm: () => {} }); }
      break;
    }

    case 'export-html': {
      if (!state.active) { toast('Open a file first'); break; }
      const html = standaloneHtml(basename(state.active), state.editor?.getValue() ?? '');
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = basename(state.active).replace(/\.it$/, '') + '.html';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast(`Exported ${a.download}`);
      break;
    }

    case 'history-refresh':
      await renderHistoryPanel();
      break;

    case 'format': {
      if (!state.active) { toast('Open a file first'); break; }
      const src = state.editor?.getValue() ?? '';
      const out = formatSource(src);
      if (out === src) { toast('Already formatted'); break; }
      state.editor?.setValue(out);
      state.dirty.set(state.active, out);
      persistDrafts();
      renderTabs();
      updateStatus();
      toast('Formatted');
      break;
    }

    case 'new-file': {
      const target = ctx.targetDir ?? (state.active ? dirname(state.active) : `${ROOT}/it`);
      modal({
        title: 'New File',
        label: `Name (in ${target.replace(ROOT, '~')})`,
        value: 'untitled.it',
        confirmText: 'Create',
        onConfirm: async (name) => {
          const path = normalize(`${target}/${name}`);
          if (await state.vfs.exists(path)) { toast('File already exists'); return; }
          await state.vfs.writeFile(path, '');
          await openFile(path);
          toast(`Created ${name}`);
        },
      });
      break;
    }

    case 'new-from-template': {
      const target = ctx.targetDir ?? `${ROOT}/it`;
      const pick = await pickerModal({
        title: 'New File from Template',
        items: Object.entries(TEMPLATES).map(([key, t]) => ({
          label: t.name, detail: t.hint, value: key,
        })),
      });
      if (!pick) break;
      const tpl = TEMPLATES[pick.value];
      modal({
        title: `New ${tpl.name}`,
        label: `Name (in ${target.replace(ROOT, '~')})`,
        value: tpl.filename,
        confirmText: 'Create',
        onConfirm: async (name) => {
          const path = normalize(`${target}/${name}`);
          if (await state.vfs.exists(path)) { toast('File already exists'); return; }
          await state.vfs.writeFile(path, tpl.source);
          await openFile(path);
          toast(`Created ${name} from ${tpl.name}`);
        },
      });
      break;
    }

    case 'save-all': {
      const paths = [...state.dirty.keys()];
      if (!paths.length) { toast('Nothing to save'); break; }
      // Save every dirty buffer, not just the one on screen.
      for (const path of paths) {
        const text = state.dirty.get(path);
        await state.vfs.writeFile(path, text);
        await historySnapshot(path, text);
        state.saved.set(path, text);
        state.dirty.delete(path);
      }
      renderTabs();
      updateStatus();
      persistDrafts(true);
      toast(`Saved ${paths.length} file${paths.length === 1 ? '' : 's'}`);
      break;
    }

    case 'new-folder': {
      const target = ctx.targetDir ?? (state.active ? dirname(state.active) : `${ROOT}/it`);
      modal({
        title: 'New Folder',
        label: `Name (in ${target.replace(ROOT, '~')})`,
        value: 'folder',
        confirmText: 'Create',
        onConfirm: async (name) => {
          const path = normalize(`${target}/${name}`);
          await state.vfs.mkdir(path, true);
          state.expanded.add(path);
          await renderTree();
          toast(`Created ${name}`);
        },
      });
      break;
    }

    case 'close-tab':
      if (state.active) closeFile(state.active);
      break;

    case 'run': {
      if (!state.active) { toast('Open a file first'); break; }
      if (state.dirty.has(state.active)) await saveActive();
      const text = state.editor?.getValue() ?? '';
      showToolWindow('console');
      clearDebugView();
      const seed = e?.shiftKey ? await promptSeed() : undefined;
      await runner.run(text, basename(state.active), { seed });
      if (previewPaneHasWindows()) showToolWindow('preview');
      break;
    }

    case 'stop':
      runner.stop();
      clearDebugView('Stopped');
      break;

    case 'dbg-run': {
      if (!state.active) { toast('Open a file first'); break; }
      if (runner.isRunning) { toast('Already running'); break; }
      if (state.dirty.has(state.active)) await saveActive();
      const set = state.breakpoints.get(state.active) ?? new Set();
      showToolWindow('debug');
      showToolWindow('console');
      const res = await runner.run(state.editor?.getValue() ?? '', basename(state.active), {
        debug: { breakpoints: [...set], stopOnEntry: set.size === 0 },
      });
      if (res.kind !== 'busy' && !runner.isPaused) clearDebugView('Program finished — no breakpoint hit');
      if (previewPaneHasWindows()) showToolWindow('preview');
      break;
    }

    case 'dbg-continue':
      if (!runner.isPaused) { await handleAction('dbg-run', ctx); break; }
      runner.continueRun();
      break;

    case 'dbg-step':
      if (!runner.isPaused) { await handleAction('dbg-run', ctx); break; }
      runner.stepOnce();
      break;

    case 'dbg-step-back':
      if (!runner.isPaused) { toast('Not paused'); break; }
      if (!runner.stepBack()) toast('Nothing to step back to');
      break;

    case 'dbg-profile': {
      if (!state.active) { toast('Open a file first'); break; }
      if (runner.isRunning) { toast('Already running'); break; }
      showToolWindow('problems');
      const res = await runner.run(state.editor?.getValue() ?? '', basename(state.active), {
        debug: { profile: true },
      });
      const counts = runner.profileCounts;
      if (!counts?.size || res.kind === 'syntax') break;
      const max = Math.max(...counts.values());
      const list = [...counts.entries()]
        .filter(([, n]) => n > 0)
        .sort((a, b) => b[1] - a[1])
        .map(([line, n]) => ({ line, message: `executed ${n}×  (${Math.round((n / max) * 100)}% of the hottest line)` }));
      renderProblems(list);
      // Heat-map the editor: the hottest line is fully marked.
      state.editor?.setHeat?.(counts, max);
      toast(`Profiled ${res.kind} run · hottest line: ${list[0]?.line ?? '-'}`);
      break;
    }

    case 'dbg-stop':
      runner.stop();
      clearDebugView('Stopped');
      break;

    case 'check': {
      if (!state.active) { toast('Open a file first'); break; }
      const res = runner.check(state.editor?.getValue() ?? '');
      const okMark = $('#editor-ok');
      if (res.ok) {
        renderProblems([]);
        state.editor?.setFaults([]);
        if (okMark) okMark.hidden = false;
        toast('No syntax errors');
      } else {
        renderProblems(res.errors);
        state.editor?.setFaults(res.errors.map((e) => e.line));
        if (okMark) okMark.hidden = true;
        showToolWindow('problems');
        state.editor?.goToLine(res.errors[0].line);
        toast(res.errors.length === 1
          ? `Syntax error on line ${res.errors[0].line}`
          : `${res.errors.length} syntax errors (first on line ${res.errors[0].line})`);
      }
      break;
    }

    case 'clear-console':
      consolePane.clear();
      break;

    case 'clear-terminal':
      showToolWindow('terminal');
      $('#terminal').replaceChildren();
      break;

    case 'toggle-theme': {
      const root = document.documentElement;
      const next = root.dataset.theme === 'light' ? 'dark' : 'light';
      root.dataset.theme = next;
      await state.vfs.setMeta('theme', next);
      break;
    }

    case 'toggle-sidebar': {
      const sb = $('#sidebar');
      const sp = $('#split-sidebar');
      const hidden = sb.style.display === 'none';
      sb.style.display = hidden ? '' : 'none';
      sp.style.display = hidden ? '' : 'none';
      break;
    }

    case 'maximize-toolwindow':
      toggleMaximizeToolWindow();
      break;

    case 'toggle-toolwindow':
    case 'collapse-toolwindow': {
      const tw = $('#toolwindow');
      const sp = $('#split-tool');
      const hidden = tw.style.display === 'none';
      tw.style.display = hidden ? '' : 'none';
      sp.style.display = hidden ? '' : 'none';
      break;
    }

    case 'refresh-tree':
      await renderTree();
      break;
    case 'close-toolwindow': {
      // The X collapses the tool window entirely; clicking a tab or rail icon
      // brings it back (showToolWindow unhides both).
      if ($('#app').classList.contains('tw-maximized')) toggleMaximizeToolWindow(false);
      $('#toolwindow').style.display = 'none';
      $('#split-tool').style.display = 'none';
      break;
    }
    case 'export': {
      const data = await state.vfs.exportAll();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `it-project-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      toast('Project exported');
      break;
    }

    case 'import': {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,application/json';
      input.addEventListener('change', async () => {
        const file = input.files?.[0];
        if (!file) return;
        try {
          const data = JSON.parse(await file.text());
          await state.vfs.importAll(data);
          await renderTree();
          toast(`Imported ${Object.keys(data.files ?? {}).length} files`);
        } catch (err) {
          toast(`Import failed: ${err.message}`);
        }
      });
      input.click();
      break;
    }

    case 'reset-vfs':
      modal({
        title: 'Reset Workspace',
        label: 'Type RESET to delete every file in this browser.',
        value: '',
        confirmText: 'Reset',
        onConfirm: async (v) => {
          if (v !== 'RESET') { toast('Cancelled'); return; }
          await state.vfs.reset();
          await seedIfEmpty(state.vfs, SEED_FILES);
          state.openFiles = [];
          state.active = null;
          state.dirty.clear();
          state.saved.clear();
          state.editor = null;
          closeFile(null);
          await renderTree();
          await openFile(`${ROOT}/it/program1.it`);
          toast('Workspace reset');
        },
      });
      break;

    case 'run-tests': {
      showToolWindow('console');
      consolePane.clear();
      const { runTests } = await import('../tests/selftest.js');
      await runTests(consolePane);
      break;
    }

    case 'help-language': {
      // Always available: the manual ships embedded, so it works even if the
      // user deleted it from the project or is offline.
      const path = `${ROOT}/it/it-lang.txt`;
      if (!(await state.vfs.exists(path))) {
        await state.vfs.writeFile(path, IT_MANUAL);
        await renderTree();
      }
      await openFile(path);
      break;
    }

    case 'help-shortcuts':
      modal({
        title: 'Keyboard Shortcuts',
        label: 'Ctrl+Enter run · Ctrl+F2 stop · Ctrl+F9 check · Ctrl+S save · Ctrl+W close · Ctrl+Space complete · Ctrl+/ comment',
        value: '',
        confirmText: 'Close',
        onConfirm: () => {},
      });
      break;

    case 'help-about':
      modal({
        title: 'About IT IDE',
        label: 'An IDE for the IT programming language. Runs entirely in your browser; projects are stored in IndexedDB.',
        value: '',
        confirmText: 'Close',
        onConfirm: () => {},
      });
      break;

    case 'complete':
      state.editor?.updateCompletion(true);
      break;

    case 'undo':
    case 'redo':
    case 'comment':
      document.execCommand(action === 'comment' ? 'insertText' : action);
      break;

    default:
      break;
  }
}

function previewPaneHasWindows() {
  return $('#preview .itwin') !== null;
}

boot().catch((err) => {
  console.error(err);
  document.body.innerHTML = `<pre style="padding:20px;color:#ff6b68;font-family:monospace">IDE failed to start:\n\n${err.stack}</pre>`;
});

// Compact (phone / narrow window) layout: collapse the sidebar and stack the
// tool window under a shorter editor so a 400px-wide screen stays usable.
const compactQuery = window.matchMedia('(max-width: 760px)');
function applyCompactLayout() {
  state.compact = compactQuery.matches;
  document.documentElement.classList.toggle('is-compact', state.compact);
}
compactQuery.addEventListener('change', () => {
  applyCompactLayout();
  state.previewPane?.growCanvas?.();
});
applyCompactLayout();

// expose a few handles for tests and debugging
window.__itide = { state, showToolWindow, handleAction };
