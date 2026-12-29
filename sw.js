const CACHE = 'wordbook-0.148.0';
const SHELL = ['./', 'index.html', 'styles.css', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png', 'src/app.js', 'src/srs.js', 'src/buttons.js', 'src/lemma.js', 'src/text.js', 'src/dict.js', 'src/quiz.js', 'src/store.js', 'src/llm.js', 'src/md.js', 'src/cands.js', 'src/speech.js', 'src/icons.js', 'src/sync.js', 'src/repo.js', 'src/img.js', 'src/relay.js', 'src/offline.js', 'src/kdict.js', 'src/prc.js', 'src/pos.js', 'src/dupes.js', 'src/fullview.js', 'src/sentrev.js', 'src/ipa.js', 'src/sounds.js', 'src/nuance.js', 'src/freq.txt'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// App files open from the device first, so the app starts fast and works offline.
// A fresh copy is fetched in the background and used the next time.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(e.request, { ignoreSearch: true });
    const fresh = fetch(e.request, { cache: 'no-cache' }).then((res) => { if (res.ok) cache.put(e.request, res.clone()); return res; });
    if (hit) { e.waitUntil(fresh.catch(() => {})); return hit; }
    try { return await fresh; } catch { return (e.request.mode === 'navigate' && (await cache.match('index.html'))) || Response.error(); }
  })());
});
