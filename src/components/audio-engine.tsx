'use client';

import { useEffect, useRef } from 'react';
import { useLibrary, usePlayer } from '@/store/app';
import { tunnelImageUrl } from '@/lib/region';
import { idbGetTrack } from '@/lib/idb';
import type { Track } from '@/lib/types';

type AudioEngineProps = {
  initialTrackId?: string;
};

export function AudioEngine({ initialTrackId }: AudioEngineProps = {}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const loadedTrackKeyRef = useRef<string | undefined>(undefined);
  const requestSeqRef = useRef<number>(0);

  const current = usePlayer((s) => s.current);
  const isPlaying = usePlayer((s) => s.isPlaying);
  const volume = usePlayer((s) => s.volume);
  const pendingSeek = usePlayer((s) => s.pendingSeek);

  // 1. Загрузка трека при смене current
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const seq = ++requestSeqRef.current;

    // Мгновенно глушим предыдущий трек перед запуском нового
    audio.pause();
    audio.currentTime = 0;

    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }

    if (!current) {
      audio.removeAttribute('src');
      audio.load();
      loadedTrackKeyRef.current = undefined;
      return;
    }

    const trackKey = `${current.id}:${current.title}:${current.artist}`;
    if (loadedTrackKeyRef.current === trackKey && audio.src) {
      return;
    }
    loadedTrackKeyRef.current = trackKey;

    (async () => {
      try {
        // Сначала проверяем скачанный трек в IndexedDB
        const saved = await idbGetTrack(current.id).catch(() => null);
        if (seq !== requestSeqRef.current) return;

        if (saved?.blob) {
          const url = URL.createObjectURL(saved.blob);
          objectUrlRef.current = url;
          audio.src = url;
          audio.load();
          if (usePlayer.getState().isPlaying) {
            await audio.play().catch(() => {});
          }
          return;
        }

        // Иначе запрашиваем полный поток через /api/stream
        const params = new URLSearchParams({
          artist: current.artist ?? '',
          title: current.title ?? '',
        });
        if (current.album) params.set('album', current.album);
        if (current.duration) params.set('duration', String(Math.round(current.duration)));
        if (current.youtubeId) params.set('ytId', current.youtubeId);

        const res = await fetch(`/api/stream?${params.toString()}`);
        if (seq !== requestSeqRef.current) return;

        const data = await res.json().catch(() => null);
        if (seq !== requestSeqRef.current) return;

        if (!res.ok || !data?.url) {
          usePlayer.getState().setPlaying(false);
          return;
        }

        audio.src = data.url;
        audio.load();

        if (usePlayer.getState().isPlaying) {
          await audio.play().catch(() => {});
        }
      } catch {
        if (seq === requestSeqRef.current) {
          usePlayer.getState().setPlaying(false);
        }
      }
    })();
  }, [current]);

  // 2. Управление Play / Pause
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !current) return;

    if (isPlaying) {
      if (audio.src) {
        audio.play().catch(() => {});
      }
    } else {
      audio.pause();
    }
  }, [isPlaying, current]);

  // 3. Громкость
  useEffect(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.volume = Math.max(0, Math.min(1, volume));
    }
  }, [volume]);

  // 4. Перемотка (Seek)
  useEffect(() => {
    if (pendingSeek === null) return;
    const audio = audioRef.current;
    if (audio && Number.isFinite(pendingSeek)) {
      try {
        audio.currentTime = pendingSeek;
      } catch {
        // ignore
      }
    }
    usePlayer.getState().clearSeek();
  }, [pendingSeek]);

  // 5. События <audio> (время, длительность, автопереключение следующего трека)
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const onTimeUpdate = () => {
      usePlayer.getState().setProgress(audio.currentTime || 0, audio.duration || 0);
    };

    const onLoadedMetadata = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        usePlayer.getState().setProgress(audio.currentTime || 0, audio.duration);
      }
    };

    const onEnded = () => {
      const state = usePlayer.getState();
      if (state.repeat === 'one') {
        audio.currentTime = 0;
        audio.play().catch(() => {});
      } else {
        state.next();
      }
    };

    const onError = () => {
      usePlayer.getState().setPlaying(false);
    };

    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);

    return () => {
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
    };
  }, []);

  // 6. MediaSession API для экрана блокировки iOS и Android
  useEffect(() => {
    if (!current || typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;

    try {
      const raw = current.artworkLarge || current.artwork;
      const proxied = raw ? tunnelImageUrl(raw) : undefined;
      const artwork = proxied
        ? [
            { src: proxied, sizes: '256x256', type: 'image/jpeg' },
            { src: proxied, sizes: '512x512', type: 'image/jpeg' },
          ]
        : [
            { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          ];

      navigator.mediaSession.metadata = new MediaMetadata({
        title: current.versionLabel ? `${current.title} (${current.versionLabel})` : current.title,
        artist: current.artist,
        album: current.album || 'Pulse',
        artwork,
      });
    } catch {
      // ignore
    }

    const p = () => usePlayer.getState();
    const safeSet = (action: MediaSessionAction, handler: MediaSessionActionHandler) => {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch {
        // unsupported
      }
    };

    safeSet('play', () => {
      p().setPlaying(true);
      audioRef.current?.play().catch(() => {});
    });
    safeSet('pause', () => {
      p().setPlaying(false);
      audioRef.current?.pause();
    });
    safeSet('previoustrack', () => p().prev());
    safeSet('nexttrack', () => p().next());
    safeSet('seekto', (d) => {
      if (typeof d.seekTime === 'number') p().seek(d.seekTime);
    });
  }, [current]);

  // Автозапуск initialTrackId при открытии по ссылке
  useEffect(() => {
    if (!initialTrackId) return;
    const lib = useLibrary.getState();
    const found = lib.likedTracks?.find((t: Track) => t.id === initialTrackId);
    if (found) {
      usePlayer.getState().playTrack(found);
    }
  }, [initialTrackId]);

  return <audio ref={audioRef} preload="auto" playsInline />;
}
