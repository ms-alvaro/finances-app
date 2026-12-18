/* Mis Finanzas – works offline (same approach as Rutas de Estancos).
   The app always opens from the copy saved on the phone (instantly, with or without signal)
   and, when online, refreshes that copy in the background. If the page changed, it tells the
   open app, which reloads itself as soon as you are not typing ("Updating the app…").
   Calls to Google (Apps Script) and Finnhub never go through this cache. */
const C = 'finanzas-v12';
const SHELL = ['./', 'index.html', 'manifest.webmanifest', 'icon.png', 'apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(C)
      .then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith('finanzas-') && k !== C).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function refresh(req, cache, cached) {
  try {
    const res = await fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' });
    if (!res || !res.ok) return res;
    const isPage = req.mode === 'navigate' || /(\/|index\.html)$/.test(new URL(req.url).pathname);
    let changed = false;
    if (cached && isPage) {
      const [a, b] = await Promise.all([cached.text(), res.clone().text()]);
      changed = a !== b;
    }
    if (isPage) {
      // the page is stored under both names ('./' and 'index.html') so an old copy is never opened
      const scope = self.registration.scope;
      await cache.put(new URL('./', scope).href, res.clone());
      await cache.put(new URL('index.html', scope).href, res.clone());
    } else {
      const key = new URL(req.url); key.search = '';
      await cache.put(key.href, res.clone());
    }
    if (changed) {
      // the page may still be starting up: tell it a few times (it ignores repeats)
      for (const wait of [0, 2000, 5000, 10000]) {
        await new Promise(r => setTimeout(r, wait));
        const cs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        cs.forEach(c => c.postMessage({ type: 'update' }));
      }
    }
    return res;
  } catch (err) {
    return null;
  }
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.origin !== location.origin) return;   // Google, Finnhub, fonts: straight to the network
  e.respondWith((async () => {
    const cache = await caches.open(C);
    const isPage = req.mode === 'navigate' || /(\/|index\.html)$/.test(u.pathname);
    const key = isPage ? new URL('index.html', self.registration.scope).href : (() => { const k = new URL(req.url); k.search = ''; return k.href; })();
    const cached = await cache.match(key);
    const fresh = refresh(req, cache, cached ? cached.clone() : null);
    e.waitUntil(fresh);
    if (cached) return cached;
    const res = await fresh;
    return res || new Response('Offline', { status: 503 });
  })());
});
