const CACHE = 'pulse-v22';
const NOW_PLAYING_TAG = 'pulse-now-playing';
const routes = ['/', '/library', '/search', '/radio', '/install'];
const files = [
  '/offline.html',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
];

async function warm(cache, path) {
  const page = await fetch(path, { cache: 'reload', credentials: 'same-origin' });
  if (!page.ok || page.redirected || /private|no-store/i.test(page.headers.get("cache-control") || "")) return;
  if (routes.includes(path)) {
    if (!page.headers.get('content-type')?.includes('text/html')) return;
    const html = await page.clone().text();
    const chunks = new Set([...html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+)"/g)].map((m) => m[1]));
    await Promise.all(
      [...chunks].map(async (url) => {
        if (!(await cache.match(url))) await cache.add(url);
      })
    );
  }
  await cache.put(path, page);
}
self.addEventListener('install', (event) =>
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await cache.add('/offline.html');
      for (const path of [...routes, ...files.slice(1)]) await warm(cache, path).catch(() => {});
    })()
  )
);
self.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys())
        if (/^pulse-v\d+$/.test(key) && key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })()
  )
);

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (
    req.method !== 'GET' ||
    url.origin !== location.origin ||
    url.pathname.startsWith('/api/') ||
    req.headers.has('range') ||
    req.headers.has('rsc') ||
    url.searchParams.has('_rsc')
  )
    return;
  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        const shell = routes.includes(url.pathname) && (await cache.match(url.pathname));
        try {
          const res = await fetch(req, { signal: AbortSignal.timeout(shell ? 1300 : 10000) });
          if (
            res.ok &&
            !res.redirected &&
            !url.search &&
            routes.includes(url.pathname) &&
            res.headers.get('content-type')?.includes('text/html') &&
            !/private|no-store/i.test(res.headers.get('cache-control') || '')
          ) {
            await cache.put(url.pathname, res.clone()).catch(() => {});
          }
          if (res.status < 500) return res;
        } catch {
          /* use the last working shell */
        }
        return shell || (await cache.match('/offline.html')) || Response.error();
      })()
    );
  } else if (url.pathname.startsWith('/_next/static/') || files.includes(url.pathname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        const cached = await cache.match(req);
        if (cached) return cached;
        const res = await fetch(req);
        if (res.ok) await cache.put(req, res.clone()).catch(() => {});
        return res;
      })()
    );
  }
});
self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'PULSE_NOW_PLAYING') {
    event.waitUntil(showNowPlaying(data.payload));
  } else if (data.type === 'PULSE_CLEAR_NOW_PLAYING') {
    event.waitUntil(closeNowPlaying());
  }
});

// ——— Lock-screen Now-Playing notification ———

async function showNowPlaying(payload) {
  const { title, artist, artwork, liked, playing } = payload || {};
  try {
    await self.registration.showNotification(title || 'Pulse', {
      tag: NOW_PLAYING_TAG,
      body: `${artist || ''}${liked ? ' · ❤️ в понравившихся' : ''}`,
      icon: artwork || '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      silent: true,
      renotify: false,
      requireInteraction: true,
      data: { ...payload, ts: Date.now() },
      actions: [
        { action: 'like', title: liked ? '💚 Убрать лайк' : '❤️ Лайк' },
        { action: 'playpause', title: playing ? '⏸ Пауза' : '▶️ Играть' },
        { action: 'next', title: '⏭ Дальше' },
      ],
    });
  } catch {
    /* notifications not permitted */
  }
}

async function closeNowPlaying() {
  try {
    const list = await self.registration.getNotifications({ tag: NOW_PLAYING_TAG });
    list.forEach((n) => n.close());
  } catch {
    /* ignore */
  }
}

self.addEventListener('notificationclick', (event) => {
  const { action } = event;
  event.notification.close();

  event.waitUntil(
    (async () => {
      const allClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });

      if (action === 'like' || action === 'next' || action === 'playpause') {
        if (allClients.length > 0) {
          for (const client of allClients) {
            client.postMessage({ type: 'PULSE_NOTIFICATION_ACTION', action });
          }
          return;
        }
        const opened = await self.clients.openWindow(`/?action=${action}`);
        if (opened) await opened.focus();
        return;
      }

      if (allClients.length > 0) {
        await allClients[0].focus();
        allClients[0].postMessage({ type: 'PULSE_NOTIFICATION_ACTION', action: 'open' });
      } else {
        await self.clients.openWindow('/');
      }
    })()
  );
});
