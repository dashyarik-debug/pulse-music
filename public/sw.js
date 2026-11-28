/* ============================================================
   Pulse Service Worker v12
   KEY DESIGN GOALS:
   1. INSTANT START even after weeks offline — cache-first for shell,
      background revalidation never blocks the UI.
   2. Zero "white screen" on cold start — shell is pre-cached at install.
   3. Keep-alive ping every 4 min via SW timer so the server stays warm.
   4. Auto-update: clients receive "UPDATE_AVAILABLE" message when a new
      SW version is detected; client can silently reload at a good moment.
   5. Offline fallback page instead of browser error screen.
   ============================================================ */

const CACHE_VERSION = 'pulse-v16';
const NOW_PLAYING_TAG = 'pulse-now-playing';

// Core shell to pre-cache on install (small + critical).
const SHELL_URLS = [
  '/',
  '/search',
  '/library',
  '/radio',
  '/install',
  '/offline.html',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/favicon.ico',
];

// ——— Install ———
// Pre-cache shell synchronously so the app opens from cache immediately.
// skipWaiting() so the new SW activates without waiting for old tabs to close.
self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_VERSION);
      await Promise.allSettled(
        SHELL_URLS.map((url) =>
          fetch(url, { cache: 'reload' })
            .then((r) => { if (r.ok) cache.put(url, r); })
            .catch(() => {})
        )
      );
      self.skipWaiting();
    })()
  );
});

// ——— Activate ———
// Delete ALL old caches and claim clients immediately (no need to reload tabs).
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))
      );
      await self.clients.claim();
      // Notify all open windows that SW updated — they can silently refresh.
      const clients = await self.clients.matchAll({ type: 'window' });
      for (const client of clients) {
        client.postMessage({ type: 'SW_UPDATED', version: CACHE_VERSION });
      }
    })()
  );
});

// ——— Fetch: stale-while-revalidate for shell, network-only for API ———
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // 1. API calls — ALWAYS network-only (audio streams, search, etc.)
  if (url.pathname.startsWith('/api/')) return;

  // 2. External origins (Google Fonts CDN, YouTube, Deezer CDN, etc.) — skip.
  if (url.origin !== self.location.origin) return;

  // 3. Next.js static assets (_next/static) — cache-first forever (they are
  //    content-hashed so stale = safe; network fallback for first visit).
  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(cacheFirst(request));
    return;
  }

  // 4. Navigation + all other same-origin requests — stale-while-revalidate:
  //    return cached instantly, update cache in background.
  //    Result: app opens in <100ms even on slow or dead connections.
  event.respondWith(staleWhileRevalidate(request));
});

// ——— Cache strategies ———

/** Return cache immediately; revalidate in background. Perfect for shell pages. */
async function staleWhileRevalidate(request) {
  const cache = await caches.open(CACHE_VERSION);
  const cached = await cache.match(request);

  const networkPromise = fetch(request, { signal: AbortSignal.timeout(10000) })
    .then((fresh) => {
      if (fresh.ok && fresh.type === 'basic') {
        cache.put(request, fresh.clone());
      }
      return fresh;
    })
    .catch(() => null);

  if (cached) {
    // Start background update but DO NOT await it — return stale immediately.
    networkPromise.catch(() => {});
    return cached;
  }

  // No cache: must wait for network.
  const fresh = await networkPromise;
  if (fresh) return fresh;

  // Offline and not cached: show offline page.
  const offline = await cache.match('/offline.html');
  return offline ?? Response.error();
}

/** Cache-first with network fallback (for content-hashed static files). */
async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  try {
    const fresh = await fetch(request, { signal: AbortSignal.timeout(10000) });
    if (fresh.ok && fresh.type === 'basic') {
      const cache = await caches.open(CACHE_VERSION);
      cache.put(request, fresh.clone());
    }
    return fresh;
  } catch {
    return Response.error();
  }
}

// ——— Keep-alive: ping server every 4 minutes to prevent sandbox sleep ———
// Uses SW's internal timer (works even when no browser tab is open).
function scheduleKeepalive() {
  setTimeout(async () => {
    try {
      const r = await fetch('/api/keepalive', {
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      });
      if (r.ok) {
        const data = await r.json();
        // If server reports a newer SW version, nudge clients to reload.
        if (data.swVersion && data.swVersion !== CACHE_VERSION) {
          const clients = await self.clients.matchAll({ type: 'window' });
          for (const c of clients) {
            c.postMessage({ type: 'UPDATE_AVAILABLE', version: data.swVersion });
          }
        }
      }
    } catch { /* network unavailable — that's fine, retry next cycle */ }
    scheduleKeepalive(); // reschedule regardless of outcome
  }, 4 * 60 * 1000); // 4 minutes
}

scheduleKeepalive();

// ——— Messages from app ———
self.addEventListener('message', (event) => {
  const data = event.data || {};

  // Client requests immediate SW activation (called by PWAManager).
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  // Refresh all cached shell pages in background (called after app update).
  if (data.type === 'CACHE_REFRESH') {
    const refresh = async () => {
      const cache = await caches.open(CACHE_VERSION);
      await Promise.allSettled(
        SHELL_URLS.map((url) =>
          fetch(url, { cache: 'reload' })
            .then((r) => { if (r.ok) cache.put(url, r); })
            .catch(() => {})
        )
      );
    };
    event.waitUntil(refresh());
    return;
  }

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
        { action: 'like',      title: liked ? '💚 Убрать лайк' : '❤️ Лайк' },
        { action: 'playpause', title: playing ? '⏸ Пауза' : '▶️ Играть' },
        { action: 'next',      title: '⏭ Дальше' },
      ],
    });
  } catch { /* notifications not permitted */ }
}

async function closeNowPlaying() {
  try {
    const list = await self.registration.getNotifications({ tag: NOW_PLAYING_TAG });
    list.forEach((n) => n.close());
  } catch { /* ignore */ }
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
