// sw.js — offline cache for the IDE shell.
// Strategy: network-first for navigations and source (so edits show up
// immediately), cache-fallback when offline. Everything is same-origin and
// static, so there is nothing to invalidate server-side.

const CACHE = 'it-ide-v1';
const SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',
  'styles/ide.css',
  'styles/animations.css',
  'src/main.js',
  'src/fs/vfs.js',
  'src/editor/editor.js',
  'src/editor/highlight.js',
  'src/docs/docs.js',
  'src/docs/lint.js',
  'src/docs/it-manual.js',
  'src/interpreter/parser.js',
  'src/interpreter/runtime.js',
  'src/interpreter/tokens.js',
  'src/shell/shell.js',
  'src/ui/console.js',
  'src/ui/findbar.js',
  'src/ui/preview.js',
  'src/ui/runner.js',
  'src/ui/terminal.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;

  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit ?? caches.match('index.html'))),
  );
});
