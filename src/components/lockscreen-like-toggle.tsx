'use client';

import { useEffect, useState } from 'react';
import { BellRing, Check } from 'lucide-react';

/**
 * Lets the user enable the lock-screen / out-of-app ❤️ Like button
 * (a persistent notification with action buttons published by the Service Worker).
 */
export function LockScreenLikeToggle() {
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>('unsupported');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (typeof Notification === 'undefined') {
      setPermission('unsupported');
      return;
    }
    setPermission(Notification.permission);
  }, []);

  if (permission === 'unsupported') return null;

  if (permission === 'granted') {
    return (
      <span
        className="inline-flex items-center gap-1 rounded-full border border-accent/30 bg-accent/10 px-2.5 py-1 text-[11px] font-bold text-accent"
        title="Лайк доступен с экрана блокировки и из шторки уведомлений"
      >
        <Check size={11} strokeWidth={3} /> Лайк вне приложения
      </span>
    );
  }

  return (
    <button
      type="button"
      disabled={busy || permission === 'denied'}
      onClick={async () => {
        setBusy(true);
        try {
          const result = await Notification.requestPermission();
          setPermission(result);
        } catch {
          /* ignore */
        } finally {
          setBusy(false);
        }
      }}
      title={
        permission === 'denied'
          ? 'Разреши уведомления для этого сайта в настройках браузера'
          : 'Включить кнопку ❤️ Лайк на экране блокировки'
      }
      className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.05] px-3 py-1 text-[11px] font-semibold text-white/75 transition-colors hover:border-accent/50 hover:text-white disabled:opacity-50"
    >
      <BellRing size={12} className="text-accent" />
      {permission === 'denied' ? 'Лайк вне приложения: разреши уведомления' : 'Лайк с экрана блокировки'}
    </button>
  );
}
