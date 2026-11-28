'use client';

import { useEffect, useRef } from 'react';
import { toggleLikeCurrentTrack, useLibrary, usePlayer } from '@/store/app';

/**
 * Lock-screen & out-of-app LIKE support.
 *
 * Publishes a persistent "now playing" notification (via the Service Worker) that carries
 * ❤️ Лайк / ⏸ Пауза / ⏭ Дальше action buttons, so the user can like a track without
 * ever opening the app — straight from the notification shade or lock screen.
 */
export function NowPlayingNotification() {
  const track = usePlayer((s) => (s.index >= 0 ? s.queue[s.index] : undefined));
  const playing = usePlayer((s) => s.playing);
  const liked = useLibrary((s) => (track ? !!s.likes[track.id] : false));
  const askedRef = useRef(false);
  const lastKeyRef = useRef<string>('');

  // Handle action buttons coming back from the Service Worker
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;

    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; action?: string } | undefined;
      if (!data || data.type !== 'PULSE_NOTIFICATION_ACTION') return;

      if (data.action === 'like') {
        toggleLikeCurrentTrack();
      } else if (data.action === 'next') {
        usePlayer.getState().next();
      } else if (data.action === 'playpause') {
        usePlayer.getState().togglePlay();
      }
    };

    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, []);

  // Support deep-link actions when the app was fully closed (?action=like)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const action = params.get('action');
    if (!action) return;
    const timer = setTimeout(() => {
      if (action === 'like') toggleLikeCurrentTrack();
      else if (action === 'next') usePlayer.getState().next();
      else if (action === 'playpause') usePlayer.getState().togglePlay();
      const url = new URL(window.location.href);
      url.searchParams.delete('action');
      window.history.replaceState({}, '', url.toString());
    }, 900);
    return () => clearTimeout(timer);
  }, []);

  // Ask for notification permission as soon as playback starts (user gesture context)
  useEffect(() => {
    if (!playing || askedRef.current) return;
    if (typeof Notification === 'undefined') return;
    askedRef.current = true;
    if (Notification.permission === 'default') {
      Notification.requestPermission()
        .then(() => {
          lastKeyRef.current = '';
        })
        .catch(() => {});
    }
  }, [playing]);

  // Re-publish the notification when the app goes to background / is being closed,
  // so media controls stay available in the notification shade.
  useEffect(() => {
    const republish = () => {
      lastKeyRef.current = '';
      const st = usePlayer.getState();
      if (st.index >= 0) {
        void navigator.serviceWorker?.ready
          .then((reg) => {
            const t = st.queue[st.index];
            if (!reg.active || !t) return;
            reg.active.postMessage({
              type: 'PULSE_NOW_PLAYING',
              payload: {
                trackId: t.id,
                title: t.versionLabel ? `${t.title} (${t.versionLabel})` : t.title,
                artist: t.artist,
                artwork: '/icons/icon-192.png',
                liked: !!useLibrary.getState().likes[t.id],
                playing: st.playing,
              },
            });
          })
          .catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', republish);
    window.addEventListener('pagehide', republish);
    return () => {
      document.removeEventListener('visibilitychange', republish);
      window.removeEventListener('pagehide', republish);
    };
  }, []);

  // Publish / refresh the now-playing notification
  useEffect(() => {
    if (!('serviceWorker' in navigator) || typeof Notification === 'undefined') return;

    const publish = async () => {
      const reg = await navigator.serviceWorker.ready.catch(() => null);
      if (!reg?.active) return;

      if (!track) {
        reg.active.postMessage({ type: 'PULSE_CLEAR_NOW_PLAYING' });
        lastKeyRef.current = '';
        return;
      }

      if (Notification.permission !== 'granted') return;

      const key = `${track.id}:${liked ? 1 : 0}:${playing ? 1 : 0}`;
      if (key === lastKeyRef.current) return;
      lastKeyRef.current = key;

      reg.active.postMessage({
        type: 'PULSE_NOW_PLAYING',
        payload: {
          trackId: track.id,
          title: track.title,
          artist: track.artist,
          artwork: track.artworkLarge || track.artwork || '/icons/icon-192.png',
          liked,
          playing,
        },
      });
    };

    void publish();
  }, [track, liked, playing]);

  return null;
}
