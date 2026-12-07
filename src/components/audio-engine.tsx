'use client';

import { useEffect, useRef } from 'react';
import { usePlayer } from '@/store/app';
import { tunnelImageUrl } from '@/lib/region';
import { idbGetTrack } from '@/lib/idb';

type AudioEngineProps = {
  initialTrackId?: string;
};

export function AudioEngine({ initialTrackId }: AudioEngineProps = {}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const lastPositionUpdateRef = useRef<number>(0);
  const stallCheckRef = useRef<{ time: number; at: number }>({ time: 0, at: Date.now() });
  const requestSeqRef = useRef(0);

  const queue = usePlayer((s) => s.queue);
  const index = usePlayer((s) => s.index);
  const playing = usePlayer((s) => s.playing);
  const volume = usePlayer((s) => s.volume);
  const pendingSeek = usePlayer((s) => s.pendingSeek);
  const streamNonce = usePlayer((s) => s.streamNonce);

  const track = index >= 0 && index < queue.length ? queue[index] : undefined;
  const activeTrackId = track?.id ?? initialTrackId;

  // 1. Загрузка трека через родной серверный поток /api/stream/[id] или офлайн-кэш IndexedDB
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }

    audio.pause();
    audio.currentTime = 0;
    audio.removeAttribute('src');
    audio.load();
    stallCheckRef.current = { time: 0, at: Date.now() };

    if (!activeTrackId) return;

    const seq = ++requestSeqRef.current;
    let cancelled = false;

    const startAudio = async () => {
      try {
        // 1. Проверяем, скачан ли трек в офлайн-хранилище (IndexedDB)
        const offlineBlob = await idbGetTrack(activeTrackId).catch(() => null);
        if (cancelled || requestSeqRef.current !== seq) return;

        if (offlineBlob instanceof Blob) {
          const url = URL.createObjectURL(offlineBlob);
          objectUrlRef.current = url;
          audio.src = url;
          audio.load();
          if (usePlayer.getState().playing) {
            await audio.play().catch(() => {});
          }
          return;
        }

        // 2. Если у трека указана прямая ссылка (например, своя загрузка)
        if (track?.directAudioUrl && !track.directAudioUrl.includes('/api/stream/')) {
          audio.src = track.directAudioUrl;
          audio.load();
          if (usePlayer.getState().playing) {
            await audio.play().catch(() => {});
          }
          return;
        }

        // 3. Родной потоковый маршрут /api/stream/[id] (вызывает getOrBuildCachedFullAudio для студийного оригинала)
        const qs = new URLSearchParams();
        if (track?.artist) qs.set('artist', track.artist);
        if (track?.title) qs.set('title', track.title);
        if (track?.duration) qs.set('duration', String(track.duration));
        if (track?.isrc) qs.set('isrc', track.isrc);
        if (track?.radioStreamUrl) qs.set('u', track.radioStreamUrl);

        const queryStr = qs.toString();
        audio.src = `/api/stream/${encodeURIComponent(activeTrackId)}${queryStr ? `?${queryStr}` : ''}`;
        audio.load();

        if (usePlayer.getState().playing) {
          await audio.play().catch(() => {});
        }
      } catch {
        if (cancelled) return;
        const cur = usePlayer.getState();
        if (cur.queue.length > 1) cur.next({ auto: true, failed: true });
        else cur.setPlaying(false);
      }
    };

    void startAudio();

    return () => {
      cancelled = true;
      audio.pause();
    };
  }, [activeTrackId, track?.artist, track?.title, track?.duration, track?.isrc, track?.directAudioUrl, track?.radioStreamUrl, streamNonce]);

  // 2. Синхронизация Play / Pause
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !activeTrackId) return;

    if (playing) {
      if (audio.src && audio.paused) {
        audio.play().catch(() => {});
      }
    } else if (!audio.paused) {
      audio.pause();
    }
  }, [playing, activeTrackId]);

  // 3. Громкость и перемотка
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = Math.min(1, Math.max(0, volume));
    }
  }, [volume]);

  useEffect(() => {
    if (pendingSeek == null || !Number.isFinite(pendingSeek)) return;
    if (audioRef.current) {
      try {
        audioRef.current.currentTime = pendingSeek;
      } catch {}
    }
  }, [pendingSeek]);

  // 4. Прогресс, переход на следующий трек и фоновая предзагрузка следующего трека (warm=1)
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    let warmedNextId = '';

    const handleTimeUpdate = () => {
      const st = usePlayer.getState();
      const dur =
        Number.isFinite(audio.duration) && audio.duration > 0
          ? audio.duration
          : track?.duration || st.duration || 0;

      (st as any).setTime?.(audio.currentTime, dur);

      // За 15 секунд до конца прогреваем следующий трек на сервере (?warm=1), чтобы переключение в фоне на iOS/Android было мгновенным
      if (dur > 20 && dur - audio.currentTime <= 15) {
        const nextTrack = st.queue[st.index + 1];
        if (nextTrack && nextTrack.id !== warmedNextId && !nextTrack.isLive) {
          warmedNextId = nextTrack.id;
          const wqs = new URLSearchParams({ warm: '1' });
          if (nextTrack.artist) wqs.set('artist', nextTrack.artist);
          if (nextTrack.title) wqs.set('title', nextTrack.title);
          if (nextTrack.duration) wqs.set('duration', String(nextTrack.duration));
          fetch(`/api/stream/${encodeURIComponent(nextTrack.id)}?${wqs.toString()}`).catch(() => {});
        }
      }

      const now = Date.now();
      if (dur > 0 && now - lastPositionUpdateRef.current >= 1000 && 'mediaSession' in navigator) {
        lastPositionUpdateRef.current = now;
        try {
          navigator.mediaSession.setPositionState({
            duration: dur,
            playbackRate: audio.playbackRate || 1,
            position: Math.min(Math.max(0, audio.currentTime), dur),
          });
        } catch {}
      }
    };

    const handleEnded = () => {
      const st = usePlayer.getState();
      if ((st as any).repeat === 'one' || (st as any).repeatMode === 'one') {
        audio.currentTime = 0;
        audio.play().catch(() => {});
      } else {
        st.next({ auto: true });
      }
    };

    const handleError = () => {
      const st = usePlayer.getState();
      if (st.queue.length > 1) st.next({ auto: true, failed: true });
      else st.setPlaying(false);
    };

    audio.addEventListener('timeupdate', handleTimeUpdate);
    audio.addEventListener('ended', handleEnded);
    audio.addEventListener('error', handleError);

    return () => {
      audio.removeEventListener('timeupdate', handleTimeUpdate);
      audio.removeEventListener('ended', handleEnded);
      audio.removeEventListener('error', handleError);
    };
  }, [track?.duration]);

  // 5. Экран блокировки iOS / Android (MediaSession)
  useEffect(() => {
    if (!track || !('mediaSession' in navigator)) return;

    const rawCover = (track as any).cover || (track as any).artwork || (track as any).thumbnail;
    const artworkUrl = rawCover ? tunnelImageUrl(rawCover) : undefined;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title || 'Unknown Track',
      artist: track.artist || 'Unknown Artist',
      album: (track as any).album || 'Pulse Music',
      artwork: artworkUrl ? [{ src: artworkUrl, sizes: '512x512', type: 'image/jpeg' }] : [],
    });

    const actions: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
      ['play', () => usePlayer.getState().setPlaying(true)],
      ['pause', () => usePlayer.getState().setPlaying(false)],
      ['previoustrack', () => usePlayer.getState().prev()],
      ['nexttrack', () => usePlayer.getState().next()],
      [
        'seekto',
        (d) => {
          if (d.seekTime != null && audioRef.current) audioRef.current.currentTime = d.seekTime;
        },
      ],
    ];

    for (const [act, fn] of actions) {
      try {
        navigator.mediaSession.setActionHandler(act, fn);
      } catch {}
    }
  }, [track]);

  // 6. Watchdog для фонового воспроизведения при выключенном экране
  useEffect(() => {
    const timer = window.setInterval(() => {
      const st = usePlayer.getState();
      const audio = audioRef.current;
      if (!audio || !st.playing || st.index < 0) return;

      if (audio.paused && !audio.ended && audio.src) {
        audio.play().catch(() => {});
        return;
      }

      const now = Date.now();
      if (Math.abs(audio.currentTime - stallCheckRef.current.time) > 0.25) {
        stallCheckRef.current = { time: audio.currentTime, at: now };
        return;
      }

      if (now - stallCheckRef.current.at > 25_000) {
        stallCheckRef.current = { time: audio.currentTime, at: now };
        if (st.queue.length > 1) st.next({ auto: true, failed: true });
        else st.setPlaying(false);
      }
    }, 4000);

    return () => window.clearInterval(timer);
  }, []);

  return <audio ref={audioRef} preload="auto" playsInline className="hidden" />;
}
