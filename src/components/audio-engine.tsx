'use client';

import { useEffect, useRef } from 'react';
import { useLibrary, usePlayer } from '@/store/app';
import { tunnelImageUrl } from '@/lib/region';
import { idbGetTrack } from '@/lib/idb';

type AudioEngineProps = {
  initialTrackId?: string;
};

declare global {
  interface Window {
    YT?: {
      Player: new (
        el: string | HTMLElement,
        opts: {
          height?: string | number;
          width?: string | number;
          videoId?: string;
          playerVars?: Record<string, string | number>;
          events?: {
            onReady?: (e: { target: YTPlayer }) => void;
            onStateChange?: (e: { data: number; target: YTPlayer }) => void;
            onError?: (e: { data?: number }) => void;
          };
        }
      ) => YTPlayer;
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

type YTPlayer = {
  loadVideoById: (videoId: string) => void;
  cueVideoById: (videoId: string) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  stopVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  setVolume: (volume: number) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
};

let ytApiPromise: Promise<void> | null = null;

function ensureYouTubeApi(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.YT && window.YT.Player) return Promise.resolve();
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<void>((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (prev) prev();
      resolve();
    };
    if (!document.querySelector('script[src*="://youtube.com"]')) {
      const tag = document.createElement('script');
      tag.src = 'https://www.://youtube.com';
      document.head.appendChild(tag);
    }
  });

  return ytApiPromise;
}

// Поиск youtubeId напрямую из браузера пользователя (обходит блокировки IP Vercel)
async function findYoutubeIdClientSide(trackId: string, artist: string, title: string): Promise<string | null> {
  const query = `${artist} - ${title} official audio`.trim();

  // 1) Пробуем серверный /api/yt-id
  try {
    const params = new URLSearchParams({ trackId, artist, title });
    const res = await fetch(`/api/yt-id?${params.toString()}`);
    if (res.ok) {
      const data = await res.json();
      if (data?.youtubeId) return data.youtubeId;
    }
  } catch {
    // ignore
  }

  // 2) Клиентский поиск через публичные Invidious / Piped API напрямую с устройства
  const searchUrls = [
    `https://nadeko.net{encodeURIComponent(query)}&type=video`,
    `https://fdn.fr{encodeURIComponent(query)}&type=video`,
    `https://artemislena.eu{encodeURIComponent(query)}&type=video`,
    `https://kavin.rocks{encodeURIComponent(query)}&filter=music_songs`,
    `https://adminforge.de{encodeURIComponent(query)}&filter=music_songs`,
    `https://private.coffee{encodeURIComponent(query)}&filter=music_songs`,
  ];

  for (const url of searchUrls) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 3500);
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(t);
      if (!res.ok) continue;
      const json = await res.json();

      // Формат Invidious (массив объектов с videoId)
      if (Array.isArray(json) && json.at(0)?.videoId) {
        return json.at(0).videoId;
      }
      // Формат Piped ({ items: [{ url: '/watch?v=...' }] })
      const firstUrl: string | undefined = Array.isArray(json?.items) ? json.items.at(0)?.url : undefined;
      const vid = firstUrl?.split('v=')?.at(1);
      if (vid && vid.length === 11) return vid;
    } catch {
      continue;
    }
  }

  return null;
}

export function AudioEngine({ initialTrackId }: AudioEngineProps = {}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const ytContainerRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<YTPlayer | null>(null);
  const ytReadyRef = useRef<boolean>(false);
  const modeRef = useRef<'none' | 'local' | 'yt'>('none');
  const objectUrlRef = useRef<string | null>(null);
  const loadedTrackKeyRef = useRef<string | undefined>(undefined);
  const requestSeqRef = useRef<number>(0);

  const current = usePlayer((s) => (s.index >= 0 ? s.queue.at(s.index) : undefined));
  const playing = usePlayer((s) => s.playing);
  const volume = usePlayer((s) => s.volume);
  const pendingSeek = usePlayer((s) => s.pendingSeek);
  const streamNonce = usePlayer((s) => s.streamNonce);

  const stopAllSources = () => {
    const audio = audioRef.current;
    if (audio) {
      try {
        audio.pause();
        audio.currentTime = 0;
        audio.removeAttribute('src');
        audio.load();
      } catch {
        // ignore
      }
    }
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    const yt = ytPlayerRef.current;
    if (yt && ytReadyRef.current) {
      try {
        yt.stopVideo();
      } catch {
        // ignore
      }
    }
    modeRef.current = 'none';
  };

  useEffect(() => {
    let cancelled = false;

    (async () => {
      await ensureYouTubeApi();
      if (cancelled || !ytContainerRef.current || !window.YT?.Player) return;

      ytPlayerRef.current = new window.YT.Player(ytContainerRef.current, {
        height: 1,
        width: 1,
        playerVars: {
          autoplay: 0,
          controls: 0,
          disablekb: 1,
          fs: 0,
          iv_load_policy: 3,
          modestbranding: 1,
          playsinline: 1,
          rel: 0,
          
        },
                events: {
          onReady: (e) => {
            ytReadyRef.current = true;
            e.target.setVolume(Math.round(usePlayer.getState().volume * 100));
            if (usePlayer.getState().playing && modeRef.current === 'yt') {
              e.target.playVideo();
            }
          },
          onStateChange: (e) => {
            if (modeRef.current !== 'yt') return;
            if (e.data === 5 && usePlayer.getState().playing) {
              e.target.playVideo();
            }
            if (e.data === 0) {
              const state = usePlayer.getState();
              if (state.repeat === 'one') {
                e.target.seekTo(0, true);
                e.target.playVideo();
              } else {
                state.next({ auto: true });
              }
            }
          },
          onError: (e: { data?: number }) => {
            if (modeRef.current !== 'yt') return;
            const code = e?.data ?? 'unknown';
            usePlayer.getState().setPlaybackError('YouTube заблокировал видео (код ' + code + ')');
            usePlayer.getState().setPlaying(false);
          },
        },

      });
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const seq = ++requestSeqRef.current;

    if (!current) {
      stopAllSources();
      loadedTrackKeyRef.current = undefined;
      return;
    }

    const trackKey = `${current.id}:${streamNonce}`;
    if (loadedTrackKeyRef.current === trackKey && modeRef.current !== 'none') {
      return;
    }
    loadedTrackKeyRef.current = trackKey;

    stopAllSources();

    (async () => {
      try {
        usePlayer.getState().setResolvingFull(true);
        usePlayer.getState().setPlaybackError(null);

        const saved = await idbGetTrack(current.id).catch(() => null);
        if (seq !== requestSeqRef.current) return;

        if (saved && audioRef.current) {
          const url = URL.createObjectURL(saved);
          objectUrlRef.current = url;
          modeRef.current = 'local';
          audioRef.current.src = url;
          audioRef.current.load();
          usePlayer.getState().setResolvingFull(false);
          usePlayer.getState().resetAutoSkip();
          if (usePlayer.getState().playing) {
            await audioRef.current.play().catch(() => {});
          }
          return;
        }

        const videoId =
          current.youtubeId ||
          (await findYoutubeIdClientSide(current.id, current.artist ?? '', current.title ?? ''));
        if (seq !== requestSeqRef.current) return;

        usePlayer.getState().setResolvingFull(false);

        if (!videoId) {
          usePlayer.getState().setPlaybackError('Трек не найден в каталоге YouTube');
          usePlayer.getState().setPlaying(false);
          return;
        }

        await ensureYouTubeApi();
        if (seq !== requestSeqRef.current) return;

        let tries = 0;
        while ((!ytPlayerRef.current || !ytReadyRef.current) && tries < 40) {
          await new Promise((r) => setTimeout(r, 100));
          if (seq !== requestSeqRef.current) return;
          tries++;
        }

        const yt = ytPlayerRef.current;
        if (!yt || !ytReadyRef.current) {
          usePlayer.getState().setPlaybackError('Плеер не готов, нажмите Play ещё раз');
          usePlayer.getState().setPlaying(false);
          return;
        }

        modeRef.current = 'yt';
        usePlayer.getState().resetAutoSkip();
        yt.setVolume(Math.round(usePlayer.getState().volume * 100));

        if (usePlayer.getState().playing) {
          yt.loadVideoById(videoId);
        } else {
          yt.cueVideoById(videoId);
        }
      } catch {
        if (seq === requestSeqRef.current) {
          usePlayer.getState().setResolvingFull(false);
          usePlayer.getState().setPlaybackError('Ошибка загрузки трека');
          usePlayer.getState().setPlaying(false);
        }
      }
    })();
  }, [current, streamNonce]);

  useEffect(() => {
    if (!current) return;

    if (modeRef.current === 'local' && audioRef.current) {
      if (playing) {
        audioRef.current.play().catch(() => {});
      } else {
        audioRef.current.pause();
      }
    } else if (modeRef.current === 'yt' && ytPlayerRef.current && ytReadyRef.current) {
      try {
        if (playing) {
          ytPlayerRef.current.playVideo();
        } else {
          ytPlayerRef.current.pauseVideo();
        }
} catch {
// ignore
}
}
}, [playing, current]);
useEffect(() => {
const clamped = Math.max(0, Math.min(1, volume));
if (audioRef.current) {
audioRef.current.volume = clamped;
}
if (ytPlayerRef.current && ytReadyRef.current) {
try {
ytPlayerRef.current.setVolume(Math.round(clamped * 100));
} catch {
// ignore
}
}
}, [volume]);
useEffect(() => {
if (pendingSeek === null) return;
if (Number.isFinite(pendingSeek)) {
if (modeRef.current === 'local' && audioRef.current) {
try {
audioRef.current.currentTime = pendingSeek;
} catch {
// ignore
}
} else if (modeRef.current === 'yt' && ytPlayerRef.current && ytReadyRef.current) {
try {
ytPlayerRef.current.seekTo(pendingSeek, true);
} catch {
// ignore
}
}
}
usePlayer.getState().clearSeek();
}, [pendingSeek]);
useEffect(() => {
const timer = setInterval(() => {
if (modeRef.current !== 'yt' || !ytPlayerRef.current || !ytReadyRef.current) return;
try {
const cur = ytPlayerRef.current.getCurrentTime() || 0;
const dur = ytPlayerRef.current.getDuration() || usePlayer.getState().duration || 0;
if (dur > 0) {
usePlayer.getState().setTime(cur, dur);
}
} catch {
// ignore
}
}, 500);
const audio = audioRef.current;
const onTimeUpdate = () => {
if (modeRef.current !== 'local' || !audio) return;
const dur =
Number.isFinite(audio.duration) && audio.duration > 0
? audio.duration
: usePlayer.getState().duration;
usePlayer.getState().setTime(audio.currentTime || 0, dur || 0);
};
const onEnded = () => {
if (modeRef.current !== 'local' || !audio) return;
const state = usePlayer.getState();
if (state.repeat === 'one') {
audio.currentTime = 0;
audio.play().catch(() => {});
} else {
state.next({ auto: true });
}
};
audio?.addEventListener('timeupdate', onTimeUpdate);
audio?.addEventListener('ended', onEnded);
return () => {
clearInterval(timer);
audio?.removeEventListener('timeupdate', onTimeUpdate);
audio?.removeEventListener('ended', onEnded);
};
}, []);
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
      title: current.versionLabel ? current.title + ' (' + current.versionLabel + ')' : current.title,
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
safeSet('play', () => p().setPlaying(true));
safeSet('pause', () => p().setPlaying(false));
safeSet('previoustrack', () => p().prev());
safeSet('nexttrack', () => p().next());
safeSet('seekto', (d) => {
if (typeof d.seekTime === 'number') p().seek(d.seekTime);
});
}, [current]);
useEffect(() => {
if (!initialTrackId) return;
const lib = useLibrary.getState();
const found = lib.likes?.[initialTrackId]?.track;
if (found) {
usePlayer.getState().playTrack(found);
}
}, [initialTrackId]);
return (
<div style={{ position: 'fixed', width: 1, height: 1, opacity: 0, pointerEvents: 'none', overflow: 'hidden' }}><audio ref={audioRef} preload="auto" playsInline />
      <div ref={ytContainerRef} />
    </div>
);
}
