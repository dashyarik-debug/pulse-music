'use client';
import { clientTimeout } from '@/lib/client-timeout';
import { useEffect } from 'react';
import { useInstall, type BeforeInstallPromptEvent } from '@/store/install';

export function PWAManager() {
  useEffect(() => {
    const mq = window.matchMedia('(display-mode: standalone)');
    const sync = () =>
      useInstall
        .getState()
        .setStandalone(mq.matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);
    sync();
    const onPrompt = (event: Event) => {
      event.preventDefault();
      useInstall.getState().setPromptEvent(event as BeforeInstallPromptEvent);
    };
    const installed = () => useInstall.getState().markInstalled();
    mq.addEventListener('change', sync);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', installed);
    if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
      void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {});
    }
    let previous = 0;
    const wake = () => {
      if (!navigator.onLine || document.hidden || Date.now() - previous < 180000) return;
      previous = Date.now();
      void fetch('/api/keepalive', { cache: 'no-store', signal: clientTimeout(68000) }).catch(() => {});
    };
    wake();
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('pageshow', wake);
    window.addEventListener('online', wake);
    return () => {
      mq.removeEventListener('change', sync);
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', installed);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('pageshow', wake);
      window.removeEventListener('online', wake);
    };
  }, []);
  return null;
}
