// main.js — wire the IDE together.

import { VFS, ROOT, basename, dirname, seedIfEmpty, normalize } from './fs/vfs.js';
import { CodeEditor } from './editor/editor.js';
import { ConsolePane } from './ui/console.js';
import { PreviewPane } from './ui/preview.js';
import { TerminalPane } from './ui/terminal.js';
import { Runner } from './ui/runner.js';
import { IT_MANUAL } from './docs/it-manual.js';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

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

function modal({ title, label, value = '', confirmText = 'OK', onConfirm }) {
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

  const close = () => back.remove();
  const ok = () => {
    const v = input.value.trim();
    close();
    if (v) onConfirm(v);
  };
  back.querySelector('[data-ok]').addEventListener('click', ok);
  back.querySelector('[data-cancel]').addEventListener('click', close);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); ok(); }
    if (e.key === 'Escape') close();
  });
  back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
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

async function renderTree() {
  // Guard against re-entrant calls (openFile → renderTree while already drawing).
  if (treeRendering) { treeQueued = true; return; }
  treeRendering = true;
  const tree = $('#tree');
  tree.replaceChildren();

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
        if (node.kind === 'dir') {
          if (state.expanded.has(node.path)) state.expanded.delete(node.path);
          else state.expanded.add(node.path);
          await renderTree();
        } else {
          await openFile(node.path);
        }
      });

      tree.append(row);
      if (node.kind === 'dir' && isOpen) await walk(node.path, depth + 1);
    }
  };

  // Render the seeded project folder as a section header, then its contents.
  const header = document.createElement('div');
  header.className = 'tree-row';
  header.style.paddingLeft = '6px';
  header.style.fontWeight = '600';
  header.innerHTML = `<span class="twisty"></span>
      <svg class="ico" viewBox="0 0 16 16" fill="#d8a44a"><path d="M1 3.5A1.5 1.5 0 012.5 2h3.3l1.6 1.8h6.1A1.5 1.5 0 0115 5.3v7.2a1.5 1.5 0 01-1.5 1.5h-11A1.5 1.5 0 011 12.5v-9z"/></svg>
      <span class="label">it</span>`;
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
      if (node.kind === 'dir') { state.expanded.add(node.path); renderTree(); }
      else openFile(node.path);
    });
    tree.append(row);
  }

  treeRendering = false;
  if (treeQueued) { treeQueued = false; await renderTree(); }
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
    tab.innerHTML = `${dirty ? '<span class="tab__dot"></span>' : ''}
      <span class="tab__name">${escapeHtml(name)}</span>
      <button class="tab__close" aria-label="Close ${escapeHtml(name)}">✕</button>`;

    tab.addEventListener('click', (e) => {
      if (e.target.closest('.tab__close')) { e.stopPropagation(); closeFile(path); return; }
      setActive(path);
    });
    tabs.append(tab);
  }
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
    state.editor.onChange = (text) => {
      if (!state.active) return;
      if (text !== state.saved.get(state.active)) state.dirty.set(state.active, text);
      else state.dirty.delete(state.active);
      renderTabs();
      updateStatus();
    };
    state.editor.onCursor = (line, col) => {
      $('#status-pos').textContent = `Ln ${line}, Col ${col}`;
    };
    state.editor.onSave = () => saveActive();
  }

  const text = state.dirty.has(path) ? state.dirty.get(path) : (await state.vfs.get(path))?.content ?? '';
  state.editor.setValue(text);
  state.editor.focus();
  $('#status-file').textContent = path.replace(ROOT, '~');
  $('#toolbar-title').textContent = basename(path);
  updateStatus();
  await renderTree();
}

function closeFile(path) {
  state.openFiles = state.openFiles.filter((p) => p !== path);
  state.dirty.delete(path);
  state.saved.delete(path);
  if (state.active === path) {
    state.active = state.openFiles.at(-1) ?? null;
    if (state.active) setActive(state.active);
    else {
      $('#editor-host').innerHTML = `<div class="empty-editor">
        <div>No file open</div>
        <div style="font-size:12px;color:var(--fg-dim)">Pick a file in the project tree, or press Ctrl+Alt+Ins</div></div>`;
      state.editor = null;
      $('#status-file').textContent = 'No file';
      $('#toolbar-title').textContent = '';
    }
  }
  renderTabs();
  renderTree();
}

async function saveActive() {
  if (!state.active) return;
  if (!state.dirty.has(state.active)) { toast('Nothing to save'); return; }
  const text = state.dirty.get(state.active);
  await state.vfs.writeFile(state.active, text);
  state.saved.set(state.active, text);
  state.dirty.delete(state.active);
  renderTabs();
  toast(`Saved ${basename(state.active)}`);
}

function updateStatus() {
  const dirty = state.dirty.has(state.active);
  $('#status-file').textContent = state.active ? `${state.active.replace(ROOT, '~')}${dirty ? ' *' : ''}` : 'No file';
}

// ---------------------------------------------------------------- toolbar state

function setRunState(kind) {
  const runBtn = $('.tool-btn.run');
  const stopBtn = $('.tool-btn.stop');
  const label = $('#status-run');
  runBtn?.classList.toggle('is-running', kind === 'running');
  if (stopBtn) stopBtn.disabled = kind !== 'running';
  if (!label) return;
  if (kind === 'running') label.innerHTML = '<span class="dot-run"></span>Running';
  else if (kind === 'done') label.innerHTML = '<span style="color:var(--ok)">● Finished</span>';
  else if (kind === 'failed') label.innerHTML = '<span style="color:var(--fault)">● Failed</span>';
  else if (kind === 'stopped') label.innerHTML = '<span style="color:var(--fg-dim)">■ Stopped</span>';
  else label.textContent = '';
}

// ---------------------------------------------------------------- boot

async function boot() {
  state.vfs = await VFS.open();
  await seedIfEmpty(state.vfs, SEED_FILES);
  await state.vfs.mkdir(ROOT, true);
  await state.vfs.mkdir(`${ROOT}/it`, true);

  state.expanded.add(`${ROOT}/it`);

  const consolePane = new ConsolePane($('#console'));
  const previewPane = new PreviewPane($('#preview'));

  const runner = new Runner({
    consolePane,
    previewPane,
    onState: setRunState,
    onSlots: (slots) => { $('#status-slots').textContent = `Slots: ${slots.size}`; },
    onProblems: renderProblems,
    onOpenPreview: () => showToolWindow('preview'),
  });

  state.runner = runner;
  state.consolePane = consolePane;

  const terminal = new TerminalPane($('#terminal'), {
    vfs: state.vfs,
    onOpenFile: (p) => openFile(p),
  });
  terminal.focus();

  // --- tool window switching ---
  $$('.tw-tab').forEach((btn) => {
    btn.addEventListener('click', () => showToolWindow(btn.dataset.tw));
  });

  await renderTree();
  await openFile(`${ROOT}/it/program1.it`);
  terminal.focus();

  // --- actions ---
  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    await handleAction(action, { consolePane, runner });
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
  });

  // --- keyboard shortcuts ---
  document.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key === 'Enter') {
      e.preventDefault();
      handleAction('run', { runner });
    } else if (mod && e.key === 'F2') {
      e.preventDefault();
      handleAction('stop', { runner, consolePane });
    } else if (mod && e.key === 'F9') {
      e.preventDefault();
      handleAction('check', { runner });
    } else if (mod && e.altKey && e.key === 'Insert') {
      e.preventDefault();
      handleAction('new-file', {});
    } else if (mod && e.key.toLowerCase() === 'w') {
      e.preventDefault();
      if (state.active) closeFile(state.active);
    } else if (mod && e.key === '`' || (mod && e.key === 'j')) {
      if (mod && e.key === '`') {
        e.preventDefault();
        handleAction('toggle-toolwindow', {});
      }
    }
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
  $$('.tw-tab').forEach((b) => b.classList.toggle('active', b.dataset.tw === name));
  $$('.tw-panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${name}`));
  $('#toolwindow').style.display = '';
  document.documentElement.style.removeProperty('--tool-h-collapsed');
}

function renderProblems(list) {
  const box = $('#problems');
  const badge = $('#problems-badge');
  box.replaceChildren();
  if (!list.length) {
    box.innerHTML = '<div style="padding:10px 12px;color:var(--fg-dim)">No problems in the current file</div>';
    badge.style.display = 'none';
    return;
  }
  badge.style.display = '';
  badge.textContent = String(list.length);
  for (const p of list) {
    const row = document.createElement('div');
    row.className = 'problem';
    row.innerHTML = `<span class="problem__ico">●</span>
      <span class="problem__line">${p.line ?? '-'}</span>
      <span class="problem__msg">${escapeHtml(p.message)}</span>`;
    row.addEventListener('click', () => {
      if (!state.editor || !p.line) return;
      const lines = state.editor.getValue().split('\n');
      let pos = 0;
      for (let i = 0; i < Math.min(p.line - 1, lines.length); i++) pos += lines[i].length + 1;
      state.editor.textarea.setSelectionRange(pos, pos);
      state.editor.focus();
    });
    box.append(row);
  }
}

// ---------------------------------------------------------------- actions

async function handleAction(action, ctx = {}) {
  // Contexts are optional: menu/toolbar clicks pass one, but the same actions
  // are reachable from the terminal and from script, so resolve lazily.
  const consolePane = ctx.consolePane ?? state.consolePane;
  const runner = ctx.runner ?? state.runner;
  switch (action) {
    case 'save':
      await saveActive();
      break;

    case 'new-file': {
      const target = state.active ? dirname(state.active) : `${ROOT}/it`;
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

    case 'new-folder': {
      const target = state.active ? dirname(state.active) : `${ROOT}/it`;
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
      await runner.run(text, basename(state.active));
      if (previewPaneHasWindows()) showToolWindow('preview');
      break;
    }

    case 'stop':
      runner.stop();
      break;

    case 'check': {
      if (!state.active) { toast('Open a file first'); break; }
      const res = runner.check(state.editor?.getValue() ?? '');
      if (res.ok) {
        renderProblems([]);
        toast('No syntax errors');
      } else {
        renderProblems([res.error]);
        showToolWindow('problems');
        toast(`Syntax error on line ${res.error.line}`);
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

// expose a few handles for tests and debugging
window.__itide = { state, showToolWindow, handleAction };
