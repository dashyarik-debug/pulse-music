'use client';

import { useEffect, useRef } from 'react';
import { usePlayer } from '@/store/app';
import { tunnelImageUrl } from '@/lib/region';
import { idbGetTrack } from '@/lib/idb';

type AudioEngineProps = {
  initialTrackId?: string;
};

declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<any> | null = null;

function loadYouTubeIframeApi(): Promise<any> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise((resolve) => {
    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prevReady?.();
      resolve(window.YT);
    };

    const existing = document.querySelector('script[data-pulse-yt-api="1"]');
    if (!existing) {
      const tag = document.createElement('script');
      const apiUrl = new URL('https://youtube.com');
      apiUrl.pathname = '/iframe_api';
      tag.src = apiUrl.toString();
      tag.async = true;
      tag.dataset.pulseYtApi = '1';
      document.head.appendChild(tag);
    }

    window.setTimeout(() => resolve(window.YT ?? null), 8000);
  });

  return ytApiPromise;
}

export function AudioEngine({ initialTrackId }: AudioEngineProps = {}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const lastPositionUpdateRef = useRef<number>(0);
  const stallCheckRef = useRef<{ time: number; at: number }>({ time: 0, at: Date.now() });
  const requestSeqRef = useRef(0);

  // YouTube IFrame fallback refs (used when /api/stream returns 404 for SoundCloud Go+ / rare albums)
  const ytContainerRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<any>(null);
  const ytActiveRef = useRef<boolean>(false);
  const ytFallbackTriedForRef = useRef<string>('');

  const queue = usePlayer((s) => s.queue);
  const index = usePlayer((s) => s.index);
  const playing = usePlayer((s) => s.playing);
  const volume = usePlayer((s) => s.volume);
  const pendingSeek = usePlayer((s) => s.pendingSeek);
  const streamNonce = usePlayer((s) => s.streamNonce);

  const track = index >= 0 && index < queue.length ? queue[index] : undefined;
  const activeTrackId = track?.id ?? initialTrackId;

  const stopYtFallback = () => {
    ytActiveRef.current = false;
    try {
      ytPlayerRef.current?.stopVideo?.();
    } catch {}
  };

  // Start official YouTube (- Topic) playback in browser when server stream returns 404
  const startYoutubeFallback = async (seq: number): Promise<boolean> => {
    const curTrack = usePlayer.getState().queue[usePlayer.getState().index] ?? track;
    if (!curTrack || curTrack.isLive) return false;

    try {
      const qs = new URLSearchParams({
        trackId: curTrack.id,
        artist: curTrack.artist || '',
        title: curTrack.title || '',
      });
      if (curTrack.duration) qs.set('duration', String(curTrack.duration));

      const res = await fetch(`/api/yt-id?${qs.toString()}`);
      if (!res.ok || requestSeqRef.current !== seq) return false;

      const data = (await res.json()) as { youtubeId?: string | null };
      const videoId = data.youtubeId;
      if (!videoId || requestSeqRef.current !== seq) return false;

      const YT = await loadYouTubeIframeApi();
      if (!YT?.Player || !ytContainerRef.current || requestSeqRef.current !== seq) return false;

      ytActiveRef.current = true;
      stallCheckRef.current = { time: 0, at: Date.now() };

      if (ytPlayerRef.current && typeof ytPlayerRef.current.loadVideoById === 'function') {
        ytPlayerRef.current.setVolume?.(Math.round(usePlayer.getState().volume * 100));
        ytPlayerRef.current.loadVideoById(videoId);
        if (!usePlayer.getState().playing) {
          ytPlayerRef.current.pauseVideo?.();
        }
        return true;
      }

      ytContainerRef.current.innerHTML = '';
      const mountEl = document.createElement('div');
      ytContainerRef.current.appendChild(mountEl);

      ytPlayerRef.current = new YT.Player(mountEl, {
        height: '1',
        width: '1',
        videoId,
        playerVars: {
          autoplay: usePlayer.getState().playing ? 1 : 0,
          controls: 0,
          disablekb: 1,
          fs: 0,
          modestbranding: 1,
          playsinline: 1,
          rel: 0,
        },
        events: {
          onReady: (ev: any) => {
            if (!ytActiveRef.current || requestSeqRef.current !== seq) return;
            ev.target?.setVolume?.(Math.round(usePlayer.getState().volume * 100));
            if (usePlayer.getState().playing) {
              ev.target?.playVideo?.();
            }
          },
          onStateChange: (ev: any) => {
            if (!ytActiveRef.current) return;
            // 0 = ENDED
            if (ev.data === 0) {
              const st = usePlayer.getState();
              if ((st as any).repeat === 'one' || (st as any).repeatMode === 'one') {
                ev.target?.seekTo?.(0, true);
                ev.target?.playVideo?.();
              } else {
                st.next({ auto: true });
              }
            }
          },
          onError: () => {
            if (!ytActiveRef.current) return;
            const st = usePlayer.getState();
            if (st.queue.length > 1) st.next({ auto: true, failed: true });
            else st.setPlaying(false);
          },
        },
      });

      return true;
    } catch {
      return false;
    }
  };

  // 1. Загрузка трека через родной серверный поток /api/stream/[id] или офлайн-кэш IndexedDB
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }

    stopYtFallback();
    ytFallbackTriedForRef.current = '';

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

        // 3. Родной потоковый маршрут /api/stream/[id]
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
        const ok = await startYoutubeFallback(seq);
        if (!ok) {
          const cur = usePlayer.getState();
          if (cur.queue.length > 1) cur.next({ auto: true, failed: true });
          else cur.setPlaying(false);
        }
      }
    };

    void startAudio();

    return () => {
      cancelled = true;
      audio.pause();
      stopYtFallback();
    };
  }, [activeTrackId, track?.artist, track?.title, track?.duration, track?.isrc, track?.directAudioUrl, track?.radioStreamUrl, streamNonce]);

  // 2. Синхронизация Play / Pause (и для <audio>, и для YouTube IFrame фоллбэка)
  useEffect(() => {
    const audio = audioRef.current;
    if (!activeTrackId) return;

    if (ytActiveRef.current && ytPlayerRef.current) {
      try {
        if (playing) ytPlayerRef.current.playVideo?.();
        else ytPlayerRef.current.pauseVideo?.();
      } catch {}
      return;
    }

    if (!audio) return;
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
    const clamped = Math.min(1, Math.max(0, volume));
    if (audioRef.current) {
      audioRef.current.volume = clamped;
    }
    if (ytPlayerRef.current?.setVolume) {
      try {
        ytPlayerRef.current.setVolume(Math.round(clamped * 100));
      } catch {}
    }
  }, [volume]);

  useEffect(() => {
    if (pendingSeek == null || !Number.isFinite(pendingSeek)) return;
    if (ytActiveRef.current && ytPlayerRef.current?.seekTo) {
      try {
        ytPlayerRef.current.seekTo(pendingSeek, true);
      } catch {}
      return;
    }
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
if (ytActiveRef.current) return;
const st = usePlayer.getState();
const dur =
Number.isFinite(audio.duration) && audio.duration > 0
? audio.duration
: track?.duration || st.duration || 0;
(st as any).setTime?.(audio.currentTime, dur);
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
if (ytActiveRef.current) return;
const st = usePlayer.getState();
if ((st as any).repeat === 'one' || (st as any).repeatMode === 'one') {
audio.currentTime = 0;
audio.play().catch(() => {});
} else {
st.next({ auto: true });
}
};
const handleError = () => {
if (ytActiveRef.current) return;
const st = usePlayer.getState();
const curTrack = st.queue[st.index];
const attemptKey = String(curTrack?.id ?? '') + ':' + String(streamNonce);
if (curTrack && ytFallbackTriedForRef.current !== attemptKey) {
ytFallbackTriedForRef.current = attemptKey;
const seq = requestSeqRef.current;
void startYoutubeFallback(seq).then((ok) => {
if (!ok && requestSeqRef.current === seq) {
const latest = usePlayer.getState();
if (latest.queue.length > 1) latest.next({ auto: true, failed: true });
else latest.setPlaying(false);
}
});
return;
}
if (st.queue.length > 1) st.next({ auto: true, failed: true });
else st.setPlaying(false);
};
audio.addEventListener('timeupdate', handleTimeUpdate);
audio.addEventListener('ended', handleEnded);
audio.addEventListener('error', handleError);
// Polling timer for YouTube IFrame progress bar & MediaSession position
const ytTicker = window.setInterval(() => {
if (!ytActiveRef.current || !ytPlayerRef.current) return;
try {
const cur = Number(ytPlayerRef.current.getCurrentTime?.() ?? 0);
const rawDur = Number(ytPlayerRef.current.getDuration?.() ?? 0);
const st = usePlayer.getState();
const dur = rawDur > 0 ? rawDur : track?.duration || st.duration || 0;
(st as any).setTime?.(cur, dur);
const now = Date.now();
if (dur > 0 && now - lastPositionUpdateRef.current >= 1000 && 'mediaSession' in navigator) {
lastPositionUpdateRef.current = now;
navigator.mediaSession.setPositionState({
duration: dur,
playbackRate: 1,
position: Math.min(Math.max(0, cur), dur),
});
}
} catch {}
}, 500);
return () => {
audio.removeEventListener('timeupdate', handleTimeUpdate);
audio.removeEventListener('ended', handleEnded);
audio.removeEventListener('error', handleError);
window.clearInterval(ytTicker);
};
}, [track?.duration, streamNonce]);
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
if (d.seekTime == null) return;
if (ytActiveRef.current && ytPlayerRef.current?.seekTo) {
ytPlayerRef.current.seekTo(d.seekTime, true);
} else if (audioRef.current) {
audioRef.current.currentTime = d.seekTime;
}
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
if (!st.playing || st.index < 0) return;
if (ytActiveRef.current && ytPlayerRef.current) {
try {
const state = ytPlayerRef.current.getPlayerState?.();
if (state === 2) ytPlayerRef.current.playVideo?.();
} catch {}
return;
}
const audio = audioRef.current;
if (!audio) return;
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

  return (
    <>
      <audio ref={audioRef} preload="auto" playsInline className="hidden" />
      <div
        ref={ytContainerRef}
        className="pointer-events-none fixed -left-[9999px] -top-[9999px] h-px w-px opacity-0"
        aria-hidden="true"
      />
    </>
  );
}
