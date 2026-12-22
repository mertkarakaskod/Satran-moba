const CACHE_NAME = 'moba-chess-v3.7.1';
const ASSETS = ['./', './index.html', './style.css', './engine.js', './app.js', './manifest.json'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE_NAME).then(c => c.addAll(ASSETS)));
});

self.addEventListener('fetch', e => {
  if (e.request.url.includes('firebase')) return;
  e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
});
