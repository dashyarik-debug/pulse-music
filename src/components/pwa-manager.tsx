'use client';

import { useEffect } from 'react';
import { useInstall, type BeforeInstallPromptEvent } from '@/store/install';

export function PWAManager() {
  useEffect(() => {
    // ——— Service Worker registration ———
    if ('serviceWorker' in navigator) {
      void (async () => {
        try {
          const reg = await navigator.serviceWorker.register('/sw.js', {
            updateViaCache: 'none', // always fetch sw.js fresh from server
          });

          // If a new SW is already waiting (from a previous update), activate it.
          if (reg.waiting) {
            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          }

          // Listen for future SW updates.
          reg.addEventListener('updatefound', () => {
            const newWorker = reg.installing;
            if (!newWorker) return;
            newWorker.addEventListener('statechange', () => {
              if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                // Silently activate: skip waiting so the update takes effect.
                // No intrusive "reload" prompt — just apply it transparently.
                newWorker.postMessage({ type: 'SKIP_WAITING' });
              }
            });
          });

          // Listen for SW messages (update notifications, etc.)
          navigator.serviceWorker.addEventListener('message', (event) => {
            const { type } = event.data || {};
            if (type === 'SW_UPDATED') {
              // SW just activated with new code — tell it to refresh shell cache.
              if (navigator.serviceWorker.controller) {
                navigator.serviceWorker.controller.postMessage({ type: 'CACHE_REFRESH' });
              }
            }
            if (type === 'UPDATE_AVAILABLE') {
              // Server signalled a newer SW version — trigger update check.
              reg.update().catch(() => {});
            }
          });

          // After SW is ready, ask it to warm the cache in background.
          // We deliberately do this AFTER the page has rendered to avoid
          // competing with the initial page load.
          setTimeout(() => {
            if (navigator.serviceWorker.controller) {
              navigator.serviceWorker.controller.postMessage({ type: 'CACHE_REFRESH' });
            }
          }, 3000);

          // Check for SW updates periodically (every 10 min while tab is open).
          setInterval(() => {
            reg.update().catch(() => {});
          }, 10 * 60 * 1000);

        } catch {
          // SW registration failed silently — app still works online.
        }
      })();
    }

    // ——— Client-side keep-alive ping ———
    // Independently of the SW timer, the page also pings the server so that
    // even when no SW is running (e.g. iOS background tab was killed) the
    // server stays warm for the next open.
    let kaTimer: ReturnType<typeof setInterval> | null = null;
    const startKeepalive = () => {
      if (kaTimer) return;
      kaTimer = setInterval(() => {
        fetch('/api/keepalive', { cache: 'no-store' }).catch(() => {});
      }, 4 * 60 * 1000);
    };
    // Start after a 30s delay so we don't interfere with the initial load.
    const kaDelay = setTimeout(startKeepalive, 30_000);

    // Also ping immediately on visibility change (page becomes visible after suspend).
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        fetch('/api/keepalive', { cache: 'no-store' }).catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    // ——— PWA install prompt ———
    const mq = window.matchMedia('(display-mode: standalone)');
    const applyStandalone = () =>
      useInstall.getState().setStandalone(
        mq.matches || (navigator as { standalone?: boolean }).standalone === true
      );
    applyStandalone();
    mq.addEventListener('change', applyStandalone);

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      useInstall.getState().setPromptEvent(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => useInstall.getState().markInstalled();
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);

    return () => {
      clearTimeout(kaDelay);
      if (kaTimer) clearInterval(kaTimer);
      document.removeEventListener('visibilitychange', onVisible);
      mq.removeEventListener('change', applyStandalone);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  return null;
}
