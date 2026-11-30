'use client';

import { useEffect, useRef } from 'react';
import { useLibrary, usePlayer } from '@/store/app';
import { tunnelImageUrl } from '@/lib/region';
import { idbGetTrack } from '@/lib/idb';

type AudioEngineProps = {
  initialTrackId?: string;
};

export function AudioEngine({ initialTrackId }: AudioEngineProps = {}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const loadedTrackKeyRef = useRef<string | undefined>(undefined);
  const requestSeqRef = useRef<number>(0);

  const current = usePlayer((s) => (s.index >= 0 ? s.queue[s.index] : undefined));
  const playing = usePlayer((s) => s.playing);
  const volume = usePlayer((s) => s.volume);
  const pendingSeek = usePlayer((s) => s.pendingSeek);
  const streamNonce = usePlayer((s) => s.streamNonce);

  // 1. Загрузка полного аудиопотока при смене трека
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const seq = ++requestSeqRef.current;

    // Мгновенно останавливаем предыдущий трек, чтобы исключить наложение звука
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

    const trackKey = `${current.id}:${streamNonce}`;
    if (loadedTrackKeyRef.current === trackKey && audio.src) {
      return;
    }
    loadedTrackKeyRef.current = trackKey;

    (async () => {
      try {
        usePlayer.getState().setResolvingFull(true);
        usePlayer.getState().setPlaybackError(null);

        // 1) Проверяем скачанный офлайн-файл в IndexedDB
        const saved = await idbGetTrack(current.id).catch(() => null);
        if (seq !== requestSeqRef.current) return;

        if (saved?.blob) {
          const url = URL.createObjectURL(saved.blob);
          objectUrlRef.current = url;
          audio.src = url;
          audio.load();
          usePlayer.getState().setResolvingFull(false);
          usePlayer.getState().resetAutoSkip();
          if (usePlayer.getState().playing) {
            await audio.play().catch(() => {});
          }
          return;
        }

        // 2) Запрашиваем полный аудиопоток с сервера через /api/stream
        const params = new URLSearchParams({
          artist: current.artist ?? '',
          title: current.title ?? '',
        });
        if (current.duration) params.set('duration', String(Math.round(current.duration)));
        if (current.youtubeId) params.set('ytId', current.youtubeId);

        const res = await fetch(`/api/stream?${params.toString()}`);
        if (seq !== requestSeqRef.current) return;

        const data = await res.json().catch(() => null);
        if (seq !== requestSeqRef.current) return;

        usePlayer.getState().setResolvingFull(false);

        if (!res.ok || !data?.url) {
          usePlayer.getState().setPlaybackError('Не удалось загрузить полный трек');
          usePlayer.getState().setPlaying(false);
          return;
        }

        audio.src = data.url;
        audio.load();
        usePlayer.getState().resetAutoSkip();

        if (usePlayer.getState().playing) {
          await audio.play().catch(() => {});
        }
      } catch {
        if (seq === requestSeqRef.current) {
          usePlayer.getState().setResolvingFull(false);
          usePlayer.getState().setPlaybackError('Ошибка воспроизведения');
          usePlayer.getState().setPlaying(false);
        }
      }
    })();
  }, [current, streamNonce]);

  // 2. Управление Play / Pause
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !current) return;

    if (playing) {
      if (audio.src) {
        audio.play().catch(() => {});
      }
    } else {
      audio.pause();
    }
  }, [playing, current]);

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

  // 5. События HTML5 <audio>
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const onTimeUpdate = () => {
      const dur = Number.isFinite(audio.duration) && audio.duration > 0
        ? audio.duration
        : usePlayer.getState().duration;
      usePlayer.getState().setTime(audio.currentTime || 0, dur || 0);
    };

    const onLoadedMetadata = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        usePlayer.getState().setTime(audio.currentTime || 0, audio.duration);
      }
    };

    const onEnded = () => {
      const state = usePlayer.getState();
      if (state.repeat === 'one') {
        audio.currentTime = 0;
        audio.play().catch(() => {});
      } else {
        state.next({ auto: true });
      }
    };

    const onError = () => {
      usePlayer.getState().setResolvingFull(false);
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

  // 6. MediaSession API для фоновой работы с выключенным экраном на iOS и Android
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
    const found = lib.likes?.[initialTrackId]?.track;
    if (found) {
      usePlayer.getState().playTrack(found);
    }
  }, [initialTrackId]);

  return <audio ref={audioRef} preload="auto" playsInline />;
}
