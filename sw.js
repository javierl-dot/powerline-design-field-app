// Powerline Design Field App service worker.
// v2: stale-while-revalidate. The cached app opens instantly (including
// offline / poor signal), and when there is signal a fresh copy is fetched
// in the background so the next open runs the latest version. The v1 worker
// was cache-first with no revalidation, so a future app.js-only change
// pushed to GitHub Pages would never reach phones that had already added
// the app to their Home Screen.
// Pole/locate records live in IndexedDB + localStorage and are untouched.
const CACHE = 'powerline-field-app-v2';
const SHELL = ['./', './index.html', './styles.css', './app.js', './manifest.webmanifest', './icon.svg'];
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  // Satellite tiles and anything cross-origin: network only (plain-map fallback handles no signal).
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const hit = await cache.match(event.request, { ignoreSearch: true });
      const refresh = fetch(event.request).then((res) => {
        if (res && res.ok) cache.put(event.request, res.clone());
        return res;
      }).catch(() => null);
      event.waitUntil(refresh);
      // Cached copy first so the app opens instantly in the field;
      // the background refresh above makes the next open current.
      // With no cached copy, wait for the network, then the shell.
      return hit || (await refresh) || cache.match('./index.html');
    })
  );
});
