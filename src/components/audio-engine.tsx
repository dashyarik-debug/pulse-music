'use client';

import { useEffect, useRef } from 'react';
import { useLibrary, usePlayer } from '@/store/app';
import { tunnelImageUrl } from '@/lib/region';
import { idbGetTrack } from '@/lib/idb';

type AudioEngineProps = {
  initialTrackId?: string;
};

const PIPED_CLIENTS = [
  'https://kavin.rocks',
  'https://adminforge.de',
  'https://private.coffee',
  'https://leptons.xyz',
  'https://garudalinux.org',
];

async function fetchJsonWithTimeout(url: string, ms = 4500) {
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(id);
  }
}

async function resolveClientFullStream(
  artist: string,
  title: string,
  knownYtId?: string | null
): Promise<string | null> {
  const query = `${artist} ${title}`.trim();

  // 1) JioSaavn (прямые 320kbps AAC/MP4 ссылки, работают в фоне на iOS)
  try {
    const saavn = await fetchJsonWithTimeout(
      `https://saavn.dev{encodeURIComponent(query)}&limit=5`,
      4500
    );
    const results = saavn?.data?.results;
    if (Array.isArray(results) && results.length > 0) {
      const normTitle = title.toLowerCase().replace(/\(.*?\)/g, '').trim();
      const match =
        results.find((r: { name?: string }) => r.name?.toLowerCase().includes(normTitle)) ??
        results.at(0);
      const urls: Array<{ quality?: string; url?: string }> = match?.downloadUrl ?? [];
      const best = urls.at(-1)?.url || urls.at(0)?.url;
      if (best) return best;
    }
  } catch {
    // ignore
  }

  // 2) Audius (прямые открытые MP3-потоки)
  try {
    const audius = await fetchJsonWithTimeout(
      `https://audius.co{encodeURIComponent(query)}&app_name=pulse_music`,
      4500
    );
    const list = audius?.data;
    const track = Array.isArray(list) ? list.at(0) : null;
    if (track?.id) {
      return `https://audius.co{encodeURIComponent(track.id)}/stream?app_name=pulse_music`;
    }
  } catch {
    // ignore
  }

  // 3) Определяем videoId через серверный /api/yt-id или клиентский Piped
  let vid = knownYtId || null;
  if (!vid) {
    try {
      const ytRes = await fetchJsonWithTimeout(
        `/api/yt-id?artist=${encodeURIComponent(artist)}&title=${encodeURIComponent(title)}`,
        5000
      );
      vid = ytRes?.youtubeId || null;
    } catch {
      // ignore
    }
  }

  // 4) Запрос аудиопотока напрямую с устройства через Piped API
  for (const base of PIPED_CLIENTS) {
    try {
      if (!vid) {
        const search = await fetchJsonWithTimeout(
          `${base}/search?q=${encodeURIComponent(`${artist} - ${title} official audio`)}&filter=music_songs`,
          4000
        );
        const items = search?.items;
        const firstUrl: string | undefined = Array.isArray(items) ? items.at(0)?.url : undefined;
        vid = firstUrl?.split('v=')?.at(1) || null;
      }
      if (!vid) continue;

      const streamData = await fetchJsonWithTimeout(`${base}/streams/${encodeURIComponent(vid)}`, 4500);
      const streams: Array<{ url?: string; mimeType?: string; bitrate?: number }> =
        streamData?.audioStreams ?? [];
      const mp4List = streams
        .filter((s) => s.url && s.mimeType?.includes('audio/mp4'))
        .sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0));
      const bestStream = mp4List.at(0);
      if (bestStream?.url) return bestStream.url;
    } catch {
      continue;
    }
  }

  return null;
}

export function AudioEngine({ initialTrackId }: AudioEngineProps = {}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const loadedTrackKeyRef = useRef<string | undefined>(undefined);
  const requestSeqRef = useRef<number>(0);

  const current = usePlayer((s) => (s.index >= 0 ? s.queue.at(s.index) : undefined));
  const playing = usePlayer((s) => s.playing);
  const volume = usePlayer((s) => s.volume);
  const pendingSeek = usePlayer((s) => s.pendingSeek);
  const streamNonce = usePlayer((s) => s.streamNonce);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const seq = ++requestSeqRef.current;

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

        const saved = await idbGetTrack(current.id).catch(() => null);
        if (seq !== requestSeqRef.current) return;

        if (saved) {
          const url = URL.createObjectURL(saved);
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

        const streamUrl = await resolveClientFullStream(
          current.artist ?? '',
          current.title ?? '',
          current.youtubeId
        );
        if (seq !== requestSeqRef.current) return;

        usePlayer.getState().setResolvingFull(false);

        if (!streamUrl) {
          usePlayer.getState().setPlaybackError('Не удалось найти полный поток для этого трека');
          usePlayer.getState().setPlaying(false);
          return;
        }

        audio.src = streamUrl;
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

  useEffect(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.volume = Math.max(0, Math.min(1, volume));
    }
  }, [volume]);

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

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const onTimeUpdate = () => {
      const dur =
        Number.isFinite(audio.duration) && audio.duration > 0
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
