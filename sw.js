// Offline-Cache. Bei Änderungen an der App die Versionsnummer erhöhen.
const CACHE = 'kursliste-v23'; // gleiche Nummer wie APP_VERSION in app.js
const FILES = ['./', 'index.html', 'app.js', 'manifest.webmanifest', 'logo.png', 'icon-192.png', 'icon-512.png', 'vendor/pdfjs/pdf.min.mjs', 'vendor/pdfjs/pdf.worker.min.mjs'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
// Netz zuerst (damit Updates ankommen), ohne Netz aus dem Cache.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  // Abgleich mit dem Rechner nie zwischenspeichern
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/')) return;
  // no-cache: immer beim Server nachfragen, ob es eine neuere Datei gibt (GitHub Pages erlaubt sonst 10 Min. Zwischenspeicher)
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});
