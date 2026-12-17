// vfs.js — an IndexedDB-backed virtual filesystem.
//
// One object store of "nodes", keyed by absolute path. Directories are
// explicit entries so empty directories survive a reload. Everything the
// shell and the editor do goes through this class.

const DB_NAME = 'it-ide';
const DB_VERSION = 1;
const STORE = 'nodes';
const META = 'meta';

export const ROOT = '/home/user';

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'path' });
        store.createIndex('parent', 'parent', { unique: false });
        store.createIndex('mtime', 'mtime', { unique: false });
      }
      if (!db.objectStoreNames.contains(META)) {
        db.createObjectStore(META, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(db, store, mode) {
  return db.transaction(store, mode).objectStore(store);
}

function reqOf(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Normalise a path: no trailing slash, no "." or "..", absolute from ROOT. */
export function normalize(path) {
  const p = path.replace(/\\/g, '/');
  const abs = p.startsWith('/') ? p : `${ROOT}/${p}`;
  const parts = [];
  for (const seg of abs.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return '/' + parts.join('/');
}

export function joinPath(dir, name) {
  return normalize(`${dir}/${name}`);
}

export function basename(path) {
  const p = normalize(path);
  if (p === '/') return '/';
  return p.slice(p.lastIndexOf('/') + 1);
}

export function dirname(path) {
  const p = normalize(path);
  if (p === '/') return '/';
  const i = p.lastIndexOf('/');
  return i <= 0 ? '/' : p.slice(0, i);
}

export function extname(path) {
  const b = basename(path);
  const i = b.lastIndexOf('.');
  return i <= 0 ? '' : b.slice(i + 1).toLowerCase();
}

const now = () => Date.now();

export class VFS {
  constructor(db) {
    this.db = db;
    this.cache = null; // Map<path, node>
  }

  static async open() {
    const db = await openDB();
    return new VFS(db);
  }

  async loadAll() {
    if (this.cache) return this.cache;
    const all = await reqOf(tx(this.db, STORE, 'readonly').getAll());
    this.cache = new Map(all.map((n) => [n.path, n]));
    return this.cache;
  }

  async get(path) {
    const all = await this.loadAll();
    return all.get(normalize(path)) || null;
  }

  async exists(path) {
    return (await this.get(path)) !== null;
  }

  async isDir(path) {
    const n = await this.get(path);
    return !!n && n.kind === 'dir';
  }

  async list(dir) {
    const all = await this.loadAll();
    const d = normalize(dir);
    return [...all.values()].filter((n) => n.parent === d && n.path !== d);
  }

  async writeFile(path, content) {
    const all = await this.loadAll();
    const p = normalize(path);
    const parent = dirname(p);
    if (!(await this.isDir(parent))) throw new Error(`no such directory: ${parent}`);
    const existing = all.get(p);
    if (existing && existing.kind === 'dir') throw new Error(`is a directory: ${p}`);
    const node = {
      path: p,
      name: basename(p),
      kind: 'file',
      parent,
      content,
      size: new TextEncoder().encode(content).length,
      mtime: now(),
      ctime: existing ? existing.ctime : now(),
      mode: existing ? existing.mode : 'rw-r--r--',
    };
    await reqOf(tx(this.db, STORE, 'readwrite').put(node));
    all.set(p, node);
    this.emit(p);
    return node;
  }

  async mkdir(path, recursive = false) {
    const all = await this.loadAll();
    const p = normalize(path);
    if (all.has(p)) {
      if (!recursive) throw new Error(`already exists: ${p}`);
      return all.get(p);
    }
    if (p === '/') return null; // the root always exists

    const parent = dirname(p);
    if (!all.has(parent)) {
      if (!recursive) throw new Error(`no such directory: ${parent}`);
      await this.mkdir(parent, true);
    }
    if (all.get(parent) && all.get(parent).kind !== 'dir') {
      throw new Error(`not a directory: ${parent}`);
    }
    const node = {
      path: p, name: basename(p), kind: 'dir', parent,
      size: 4096, mtime: now(), ctime: now(), mode: 'rwxr-xr-x',
    };
    await reqOf(tx(this.db, STORE, 'readwrite').put(node));
    all.set(p, node);
    this.emit(p);
    return node;
  }

  async remove(path, recursive = false) {
    const all = await this.loadAll();
    const p = normalize(path);
    const node = all.get(p);
    if (!node) throw new Error(`cannot remove '${p}': No such file or directory`);
    if (node.kind === 'dir') {
      const kids = [...all.values()].filter((n) => n.parent === p);
      if (kids.length && !recursive) throw new Error(`cannot remove '${p}': Directory not empty`);
      for (const k of kids) await this.remove(k.path, true);
    }
    await reqOf(tx(this.db, STORE, 'readwrite').delete(p));
    all.delete(p);
    this.emit(p);
  }

  async rename(from, to) {
    const all = await this.loadAll();
    const a = normalize(from);
    const b = normalize(to);
    const node = all.get(a);
    if (!node) throw new Error(`cannot move '${a}': No such file or directory`);
    if (all.has(b)) throw new Error(`cannot move: target exists: ${b}`);

    const move = async (src, dst) => {
      const n = all.get(src);
      await reqOf(tx(this.db, STORE, 'readwrite').delete(src));
      all.delete(src);
      const updated = { ...n, path: dst, parent: dirname(dst), name: basename(dst) };
      await reqOf(tx(this.db, STORE, 'readwrite').put(updated));
      all.set(dst, updated);
      if (updated.kind === 'dir') {
        for (const k of [...all.values()].filter((x) => x.parent === src)) {
          await move(k.path, `${dst}/${basename(k.path)}`);
        }
      }
    };
    await move(a, b);
    this.emit(b);
  }

  // --- persistence helpers -------------------------------------------------

  async getMeta(key, fallback = null) {
    const r = await reqOf(tx(this.db, META, 'readonly').get(key));
    return r ? r.value : fallback;
  }

  async setMeta(key, value) {
    await reqOf(tx(this.db, META, 'readwrite').put({ key, value }));
  }

  /** Wipe everything. Used by `reset` and by the tests. */
  async reset() {
    await reqOf(tx(this.db, STORE, 'readwrite').clear());
    await reqOf(tx(this.db, META, 'readwrite').clear());
    this.cache = new Map();
  }

  async exportAll() {
    const all = await this.loadAll();
    const files = {};
    for (const n of all.values()) {
      if (n.kind === 'file') files[n.path] = n.content;
    }
    return { version: 1, exportedAt: new Date().toISOString(), files };
  }

  async importAll(data, { overwrite = true } = {}) {
    for (const [path, content] of Object.entries(data.files || {})) {
      const p = normalize(path);
      await this.mkdir(dirname(p), true);
      if (!overwrite && await this.exists(p)) continue;
      await this.writeFile(p, content);
    }
  }

  // --- change notification -------------------------------------------------

  onChange(fn) {
    this.listeners ??= new Set();
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(path) {
    if (!this.listeners) return;
    for (const fn of this.listeners) fn(path);
  }
}

/** Create the default project tree the first time the IDE runs. */
export async function seedIfEmpty(vfs, files) {
  const seeded = await vfs.getMeta('seeded');
  if (seeded) return false;
  await vfs.mkdir(ROOT, true);
  await vfs.mkdir(`${ROOT}/it`, true);
  for (const [name, content] of Object.entries(files)) {
    // Seed files are returned as they are; `null` means "provided elsewhere".
    if (content == null) continue;
    await vfs.writeFile(`${ROOT}/it/${name}`, content);
  }
  await vfs.setMeta('seeded', true);
  return true;
}
