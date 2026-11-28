'use client';

import { useEffect, useRef } from 'react';
import { useLibrary, usePlayer } from '@/store/app';
import { useTurbo } from '@/store/turbo';
import { tunnelImageUrl } from '@/lib/region';
import { idbGetTrack } from '@/lib/idb';
import { resolveAudioClientSide, type ClientAudioResult } from '@/lib/client-audio-resolver';
import type { Track } from '@/lib/types';

type YTPlayerInstance = {
  loadVideoById: (videoId: string, startSeconds?: number) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  stopVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  setVolume: (vol: number) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  destroy: () => void;
};

declare global {
  interface Window {
    YT?: {
      Player: new (
        el: HTMLElement | string,
        opts: {
          videoId?: string;
          width?: string | number;
          height?: string | number;
          playerVars?: Record<string, string | number>;
          events?: {
            onReady?: (e: { target: YTPlayerInstance }) => void;
            onStateChange?: (e: { data: number; target: YTPlayerInstance }) => void;
            onError?: (e: { data: number }) => void;
          };
        }
      ) => YTPlayerInstance;
      PlayerState?: { ENDED: number; PLAYING: number; PAUSED: number; BUFFERING: number };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<void> | null = null;
function loadYoutubeIframeApi(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.YT?.Player) return Promise.resolve();
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<void>((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve();
    };
    const existing = document.querySelector('script[src="https://www.youtube.com/iframe_api"]');
    if (!existing) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.async = true;
      document.head.appendChild(tag);
    }
  });
  return ytApiPromise;
}

function buildStreamUrl(track: Track, nonce = 0, warm = false): string {
  if (track.isLive && track.radioStreamUrl && !warm) {
    return `/api/stream/${encodeURIComponent(track.id)}?u=${encodeURIComponent(track.radioStreamUrl)}`;
  }
  const params = new URLSearchParams({
    artist: track.artist,
    title: track.title,
    duration: String(track.duration || 0),
  });
  if (track.isrc) params.set('isrc', track.isrc);
  if (nonce > 0) params.set('v', String(nonce));
  if (warm) params.set('warm', '1');
  return `/api/stream/${encodeURIComponent(track.id)}?${params.toString()}`;
}

/**
 * Uninterruptible Background & Screen-Off Native Audio Engine:
 * - 100% of tracks play natively through HTML5 <audio> (/api/stream/[id] standard M4A / MP3 / Live Radio / Offline Blob).
 * - Continues playing when minimizing/exiting the app or locking/turning off the phone screen on Android & iPhone.
 * - Synchronous track transitions + server-side next-track pre-warming keep OS background audio sessions alive across the entire queue.
 * - Optional YT video clip mode is only active while FullPlayer is open in 'video' view, and automatically hands off
 *   to native <audio> at the exact current second if the screen locks or app goes to background.
 */
export function AudioEngine() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const loadedAudioKeyRef = useRef<string | undefined>(undefined);
  const handoffSeekRef = useRef<number | null>(null);
  const lastPositionUpdateRef = useRef<number>(0);
  const historyLoggedRef = useRef<string | null>(null);
  const skipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastProgressRef = useRef<{ time: number; at: number }>({ time: 0, at: Date.now() });

  /** Robustly starts playback, retrying a few times (mobile browsers may reject play() in background). */
  const playAudioSafely = (attempt = 0) => {
    const audio = audioRef.current;
    if (!audio || !audio.src) return;
    audio.play().catch(() => {
      if (attempt < 3 && usePlayer.getState().playing) {
        setTimeout(() => playAudioSafely(attempt + 1), 350 * (attempt + 1));
      }
    });
  };

  /** Auto-skips an unplayable track instead of stopping the whole queue. */
  const autoSkipBrokenTrack = (reason: string) => {
    if (skipTimerRef.current) clearTimeout(skipTimerRef.current);
    const st = usePlayer.getState();
    if (!st.playing || st.index < 0) return;
    st.setResolvingFull(false);
    st.setPlaybackError(reason);
    skipTimerRef.current = setTimeout(() => {
      const cur = usePlayer.getState();
      if (cur.queue.length > 1) cur.next({ auto: true, failed: true });
      else cur.setPlaying(false);
    }, 500);
  };

  const ytMountRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const ytReadyRef = useRef(false);
  const loadedYtVidRef = useRef<string | null>(null);

  const current = usePlayer((s) => (s.index >= 0 ? s.queue[s.index] : undefined));
  const nextInQueue = usePlayer((s) =>
    s.index >= 0 && s.queue.length > 1
      ? s.queue[s.index + 1 < s.queue.length ? s.index + 1 : 0]
      : undefined
  );
  const playing = usePlayer((s) => s.playing);
  const expanded = usePlayer((s) => s.expanded);
  const volume = usePlayer((s) => s.volume);
  const pendingSeek = usePlayer((s) => s.pendingSeek);
  const activeYoutubeId = usePlayer((s) => s.activeYoutubeId);
  const videoViewMode = usePlayer((s) => s.videoViewMode);
  const streamNonce = usePlayer((s) => s.streamNonce);

  // When the built-in VPN tunnel is ON we never touch youtube.com from the device —
  // audio already comes from our own server, so the embedded clip player stays disabled.
  const tunnelOn = useTurbo((s) => s.enabled);

  const id = current?.id;
  const usingYoutubeVideo = Boolean(
    !tunnelOn &&
      expanded &&
      videoViewMode === 'video' &&
      activeYoutubeId &&
      current &&
      !current.isLive &&
      typeof document !== 'undefined' &&
      !document.hidden
  );

  // Hydrate cloud likes on boot
  useEffect(() => {
    void useLibrary.getState().hydrateCloudLikes();
  }, []);

  // Automatically hand off from Video Clip mode to Native Background <audio> if screen locks or app is minimized!
  useEffect(() => {
    const handleVisibilityOrHide = () => {
      if (document.hidden) {
        const st = usePlayer.getState();
        if (st.videoViewMode === 'video') {
          let resumeAt = st.currentTime;
          if (ytPlayerRef.current && ytReadyRef.current) {
            try {
              const ytTime = ytPlayerRef.current.getCurrentTime?.();
              if (typeof ytTime === 'number' && ytTime > 0) resumeAt = ytTime;
              ytPlayerRef.current.pauseVideo();
            } catch {
              /* ignore */
            }
          }
          handoffSeekRef.current = resumeAt > 0.5 ? resumeAt : null;
          st.setVideoViewMode('cover');
        } else if (st.playing && audioRef.current && audioRef.current.paused && st.index >= 0) {
          audioRef.current.play().catch(() => {});
        }
      }
    };

    const handleOnline = () => {
      const st = usePlayer.getState();
      if (st.playing && st.videoViewMode === 'cover' && audioRef.current && audioRef.current.paused && st.index >= 0) {
        audioRef.current.play().catch(() => {});
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityOrHide);
    window.addEventListener('pagehide', handleVisibilityOrHide);
    window.addEventListener('online', handleOnline);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityOrHide);
      window.removeEventListener('pagehide', handleVisibilityOrHide);
      window.removeEventListener('online', handleOnline);
    };
  }, []);

  // Resolve YouTube video candidates in background (non-blocking — only used if user taps «Клип»)
  useEffect(() => {
    if (!current || !id) return;
    if (current.isLive || id.startsWith('up_') || id.startsWith('rd_') || id.startsWith('au_')) {
      usePlayer.getState().setActiveYoutubeId(null);
      return;
    }

    if (current.versionLabel !== undefined && (current.youtubeCandidates?.length || current.youtubeId)) {
      const cands = current.youtubeCandidates?.length
        ? current.youtubeCandidates
        : current.youtubeId
          ? [current.youtubeId]
          : [];
      const st = usePlayer.getState();
      if (!cands.includes(st.activeYoutubeId ?? '')) {
        st.setYoutubeResolution(cands);
      }
      return;
    }

    let cancelled = false;
    const qs = new URLSearchParams({
      id,
      artist: current.artist,
      title: current.title,
      duration: String(current.duration || 0),
      ...(current.isrc ? { isrc: current.isrc } : {}),
    });

    fetch(`/api/resolve?${qs.toString()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          data: {
            youtubeId?: string | null;
            youtubeCandidates?: string[];
            directAudioUrl?: string | null;
            versionLabel?: string | null;
          } | null
        ) => {
          if (cancelled || !data) return;
          const cands =
            data.youtubeCandidates && data.youtubeCandidates.length > 0
              ? data.youtubeCandidates
              : data.youtubeId
                ? [data.youtubeId]
                : [];
          usePlayer.getState().updateTrackInQueue(id, {
            versionLabel: data.versionLabel ?? null,
            ...(cands.length > 0 ? { youtubeId: cands[0], youtubeCandidates: cands } : {}),
          });
          if (cands.length > 0) usePlayer.getState().setYoutubeResolution(cands);
        }
      )
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [id, current]);

  // ———————————————————————— Primary Native HTML5 <audio> Controller ————————————————————————
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    if (!id || !current) {
      loadedAudioKeyRef.current = undefined;
      audio.pause();
      audio.removeAttribute('src');
      return;
    }

    if (usingYoutubeVideo) {
      // Save current audio position for future handoff and pause native <audio> while clip is actively viewed
      if (!audio.paused) {
        handoffSeekRef.current = audio.currentTime;
        audio.pause();
      }
      return;
    }

    const loadKey = `${id}::${streamNonce}::${current.directAudioUrl ?? ''}`;
    const alreadyLoaded = loadedAudioKeyRef.current === loadKey;

    if (alreadyLoaded) {
      // Returning from Video Clip mode back to Cover/Background Audio mode on the SAME track!
      const resumeTime = handoffSeekRef.current ?? usePlayer.getState().currentTime;
      handoffSeekRef.current = null;
      if (resumeTime > 0.5 && Number.isFinite(audio.duration) && Math.abs(audio.currentTime - resumeTime) > 1.2) {
        try {
          audio.currentTime = resumeTime;
        } catch {
          /* ignore */
        }
      }
      if (usePlayer.getState().playing && audio.paused) {
        audio.play().catch(() => {});
      }
      return;
    }

    loadedAudioKeyRef.current = loadKey;
    const track = current;
    const isOfflineDownloaded = !track.isLive && Boolean(useLibrary.getState().downloads[id]);

    // ———————————————————————— 1. Instant preview (plays at once, ~200ms) ————————————————————————
    // If track has official Deezer/iTunes previewUrl, start playing it immediately
    // so the user hears sound without waiting for full-track resolution.
    const previewUrl = track.previewUrl;
    let previewStarted = false;
    let fullTrack: { url: string; duration: number } | null = null;

    if (!isOfflineDownloaded && !usingYoutubeVideo && previewUrl && !previewStarted) {
      previewStarted = true;
      audio.removeAttribute('src');
      audio.load();

      usePlayer.getState().setResolvingFull(true);
      usePlayer.getState().setClientResolving(false);
      lastProgressRef.current = { time: 0, at: Date.now() };

      const startPreview = () => {
        audio.src = previewUrl;
        if (usePlayer.getState().playing) playAudioSafely();
      };

      const previewTimer = window.setTimeout(startPreview, 200);

      // ———————————————————————— 2. Background full-track resolution (non-blocking) ————————————————————————
      // Try Audius client-side first, then server /api/stream/[id] — both with 6s cap.
      let fullResolved = false;

      const tryFullTrack = async () => {
        // Client-side: Audius only (CORS-safe, user's IP)
        let clientResult: ClientAudioResult | null = null;
        try {
          clientResult = await resolveAudioClientSide({
            artist: track.artist,
            title: track.title,
            duration: track.duration,
            timeoutMs: 6000,
          });
        } catch {
          clientResult = null;
        }

        if (clientResult && !fullResolved) {
          fullResolved = true;
          fullTrack = { url: clientResult.audioUrl, duration: clientResult.duration };
          switchToFullTrack();
          return;
        }

        // Server fallback: /api/stream/[id] with 6s timeout
        const serverCtrl = new AbortController();
        const serverTimer = setTimeout(() => serverCtrl.abort(), 6000);

        try {
          const res = await fetch(buildStreamUrl(track, streamNonce), {
            signal: serverCtrl.signal,
            headers: { Range: 'bytes=0-' },
          });
          clearTimeout(serverTimer);

          if (res.ok && !fullResolved) {
            fullResolved = true;
            fullTrack = { url: buildStreamUrl(track, streamNonce), duration: track.duration };
            switchToFullTrack();
          }
        } catch {
          /* server unavailable or timeout — preview keeps playing */
        }
      };

      void tryFullTrack();

      const switchToFullTrack = () => {
        if (!fullTrack) return;
        const { url, duration } = fullTrack;

        // Preserve playback position when switching from preview to full track
        const pos = audio.currentTime;
        audio.removeAttribute('src');
        audio.load();
        audio.src = url;

        // Restore position once metadata loads
        const onMeta = () => {
          try {
            if (pos > 0 && pos < audio.duration) audio.currentTime = pos;
          } catch {
            /* ignore */
          }
          audio.removeEventListener('loadedmetadata', onMeta);
        };
        audio.addEventListener('loadedmetadata', onMeta);

        usePlayer.getState().setClientResolving(false);
        usePlayer.getState().setClientAudioResult(url, duration, fullTrack ? 'audius' : null);
        usePlayer.getState().setResolvingFull(false);

        if (usePlayer.getState().playing) {
          audio.play().catch(() => {});
        }
      };

      return () => {
        previewStarted = false;
        fullResolved = true;
        window.clearTimeout(previewTimer);
      };
    }

    // ———————————————————————— 3. No preview: go straight to client + server resolution ————————————————————————
    if (!isOfflineDownloaded && !usingYoutubeVideo) {
      audio.removeAttribute('src');
      audio.load();

      usePlayer.getState().setResolvingFull(true);
      usePlayer.getState().setClientResolving(false);
      lastProgressRef.current = { time: 0, at: Date.now() };

      let fullResolved = false;

      const tryFullTrackNoPreview = async () => {
        let clientResult: ClientAudioResult | null = null;
        try {
          clientResult = await resolveAudioClientSide({
            artist: track.artist,
            title: track.title,
            duration: track.duration,
            timeoutMs: 6000,
          });
        } catch {
          clientResult = null;
        }

        if (clientResult && !fullResolved) {
          fullResolved = true;
          audio.src = clientResult.audioUrl;
          usePlayer.getState().setClientAudioResult(clientResult.audioUrl, clientResult.duration, clientResult.source);
          usePlayer.getState().setResolvingFull(false);
          if (usePlayer.getState().playing) playAudioSafely();
          return;
        }

        const serverCtrl = new AbortController();
        const serverTimer = setTimeout(() => serverCtrl.abort(), 6000);

        try {
          const res = await fetch(buildStreamUrl(track, streamNonce), {
            signal: serverCtrl.signal,
            headers: { Range: 'bytes=0-' },
          });
          clearTimeout(serverTimer);

          if (res.ok && !fullResolved) {
            fullResolved = true;
            audio.src = buildStreamUrl(track, streamNonce);
            usePlayer.getState().setClientAudioResult(buildStreamUrl(track, streamNonce), track.duration, 'server');
            usePlayer.getState().setResolvingFull(false);
            if (usePlayer.getState().playing) playAudioSafely();
          }
        } catch {
          /* nothing resolved — track stays silent or shows playbackError elsewhere */
        }
      };

      void tryFullTrackNoPreview();
      return;
    }

    // Offline downloaded track path (reads full audio blob from IndexedDB)
    if (isOfflineDownloaded) {
      let cancelled = false;
      (async () => {
        let src = buildStreamUrl(track, streamNonce);
        try {
          const blob = await idbGetTrack(id);
          if (blob && blob.size > 200_000) {
            if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
            const url = URL.createObjectURL(blob);
            objectUrlRef.current = url;
            src = url;
          }
        } catch {
          /* fallback to network stream */
        }
        if (cancelled) return;
        lastProgressRef.current = { time: 0, at: Date.now() };
        audio.src = src;
        if (usePlayer.getState().playing && !usingYoutubeVideo) playAudioSafely();
      })();

      return () => {
        cancelled = true;
      };
    }

    // Otherwise (usingYoutubeVideo) — nothing to do for native <audio>, video clip handles playback
    return;
  }, [id, current, usingYoutubeVideo, streamNonce]);

  // Pre-warm NEXT track's full M4A file in server SSD cache so screen-off auto-advance starts in <50ms!
  useEffect(() => {
    if (!nextInQueue || nextInQueue.id === id || nextInQueue.isLive) return;
    if (nextInQueue.id.startsWith('up_') || nextInQueue.id.startsWith('rd_') || nextInQueue.id.startsWith('au_')) {
      return;
    }

    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      fetch(buildStreamUrl(nextInQueue, 0, true), { signal: ctrl.signal }).catch(() => {});
    }, 1500);

    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [id, nextInQueue]);

  // Lock-screen / notification-shade / Bluetooth MediaSession metadata.
  // Artwork MUST be same-origin: a blocked or slow CDN image makes Android drop the media notification.
  useEffect(() => {
    if (!current || !('mediaSession' in navigator)) return;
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
      /* ignore */
    }
  }, [current]);

  // Play / pause sync + MediaSession playbackState
  useEffect(() => {
    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
      } catch {
        /* ignore */
      }
    }

    const audio = audioRef.current;
    const yt = ytPlayerRef.current;

    if (usingYoutubeVideo) {
      audio?.pause();
      if (yt && ytReadyRef.current) {
        try {
          if (playing) yt.playVideo();
          else yt.pauseVideo();
        } catch {
          /* ignore */
        }
      }
      return;
    }

    if (yt && ytReadyRef.current) {
      try {
        yt.pauseVideo();
      } catch {
        /* ignore */
      }
    }

    if (!audio || !id) return;
    if (playing) {
      if (audio.paused) playAudioSafely();
    } else if (!audio.paused) {
      audio.pause();
    }
  }, [playing, id, usingYoutubeVideo]);

  // Background watchdog: revives a stalled/paused stream and auto-skips tracks that never start
  useEffect(() => {
    const timer = window.setInterval(() => {
      const st = usePlayer.getState();
      const audio = audioRef.current;
      if (!audio || !st.playing || st.index < 0) return;
      if (st.videoViewMode === 'video' && st.expanded && !document.hidden) return;

      if (audio.error) {
        autoSkipBrokenTrack('Трек недоступен — переключаю дальше');
        return;
      }

      if (audio.paused && !audio.ended) {
        playAudioSafely();
        return;
      }

      const now = Date.now();
      const progressed = Math.abs(audio.currentTime - lastProgressRef.current.time) > 0.25;
      if (progressed) {
        lastProgressRef.current = { time: audio.currentTime, at: now };
        return;
      }

      // No progress for 22s while "playing" -> stream is dead, move to the next track
      if (now - lastProgressRef.current.at > 22_000) {
        lastProgressRef.current = { time: audio.currentTime, at: now };
        autoSkipBrokenTrack('Поток завис — переключаю на следующий трек');
      }
    }, 4000);

    return () => {
      window.clearInterval(timer);
      if (skipTimerRef.current) clearTimeout(skipTimerRef.current);
    };
  }, []);

  // Volume sync
  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume;
    if (ytPlayerRef.current && ytReadyRef.current) {
      try {
        ytPlayerRef.current.setVolume(Math.round(volume * 100));
      } catch {
        /* ignore */
      }
    }
  }, [volume]);

  // Seek sync
  useEffect(() => {
    if (pendingSeek == null) return;
    if (usingYoutubeVideo) {
      if (ytPlayerRef.current && ytReadyRef.current) {
        try {
          ytPlayerRef.current.seekTo(pendingSeek, true);
        } catch {
          /* ignore */
        }
      }
    } else if (audioRef.current) {
      try {
        audioRef.current.currentTime = pendingSeek;
      } catch {
        handoffSeekRef.current = pendingSeek;
      }
    }
    usePlayer.getState().clearSeek();
  }, [pendingSeek, usingYoutubeVideo]);

  // ———————————————————————— Optional Foreground-Only Video Clip Stage ————————————————————————
  useEffect(() => {
    if (!usingYoutubeVideo || !activeYoutubeId) return;
    let cancelled = false;
    const startAt = Math.floor(handoffSeekRef.current ?? usePlayer.getState().currentTime ?? 0);

    void loadYoutubeIframeApi().then(() => {
      if (cancelled || !window.YT?.Player || !ytMountRef.current) return;

      if (!ytPlayerRef.current) {
        loadedYtVidRef.current = activeYoutubeId;
        ytPlayerRef.current = new window.YT.Player(ytMountRef.current, {
          videoId: activeYoutubeId,
          width: '100%',
          height: '100%',
          playerVars: {
            autoplay: 1,
            playsinline: 1,
            rel: 0,
            modestbranding: 1,
            iv_load_policy: 3,
            start: startAt > 1 ? startAt : 0,
            origin: window.location.origin,
          },
          events: {
            onReady: (e) => {
              ytReadyRef.current = true;
              try {
                e.target.setVolume(Math.round(usePlayer.getState().volume * 100));
                if (startAt > 1) e.target.seekTo(startAt, true);
                if (usePlayer.getState().playing) e.target.playVideo();
              } catch {
                /* ignore */
              }
            },
            onStateChange: (e) => {
              const st = usePlayer.getState();
              // Ignore YT pause events when not in foreground video mode or when screen just locked!
              if (st.videoViewMode !== 'video' || !st.expanded || document.hidden) {
                return;
              }
              if (e.data === 0) {
                if (st.repeat === 'one') {
                  e.target.seekTo(0, true);
                  e.target.playVideo();
                } else {
                  st.next();
                }
              } else if (e.data === 1) {
                st.setPlaybackError(null);
                st.setPlaying(true);
              } else if (e.data === 2) {
                st.setPlaying(false);
              }
            },
            onError: () => {
              loadedYtVidRef.current = null;
              const nextVid = usePlayer.getState().tryNextYoutubeCandidate();
              if (nextVid && ytPlayerRef.current && ytReadyRef.current) {
                loadedYtVidRef.current = nextVid;
                try {
                  ytPlayerRef.current.loadVideoById(nextVid, startAt);
                } catch {
                  usePlayer.getState().setVideoViewMode('cover');
                }
              } else {
                // Fall back seamlessly to native <audio>!
                usePlayer.getState().setPlaybackError(null);
                usePlayer.getState().setVideoViewMode('cover');
              }
            },
          },
        });
      } else if (ytReadyRef.current) {
        if (loadedYtVidRef.current !== activeYoutubeId) {
          loadedYtVidRef.current = activeYoutubeId;
          try {
            ytPlayerRef.current.loadVideoById(activeYoutubeId, startAt);
            if (!usePlayer.getState().playing) ytPlayerRef.current.pauseVideo();
          } catch {
            usePlayer.getState().setVideoViewMode('cover');
          }
        } else {
          try {
            if (startAt > 1) ytPlayerRef.current.seekTo(startAt, true);
            if (usePlayer.getState().playing) ytPlayerRef.current.playVideo();
          } catch {
            /* ignore */
          }
        }
      }
    });

    return () => {
      cancelled = true;
    };
  }, [usingYoutubeVideo, activeYoutubeId]);

  // Poll YouTube player progress ONLY while foreground video clip mode is active
  useEffect(() => {
    if (!usingYoutubeVideo) return;
    const timer = window.setInterval(() => {
      const yt = ytPlayerRef.current;
      if (!yt || !ytReadyRef.current) return;
      try {
        const cur = yt.getCurrentTime?.() ?? 0;
        const dur = yt.getDuration?.() ?? 0;
        if (Number.isFinite(cur) && dur > 0) {
          usePlayer.getState().setTime(cur, dur);
        }
      } catch {
        /* ignore */
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, [usingYoutubeVideo]);

  // Lock-screen & headset MediaSession action handlers
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    const p = () => usePlayer.getState();
    const safeSet = (action: MediaSessionAction, handler: MediaSessionActionHandler) => {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch {
        /* action unsupported on this browser */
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
    safeSet('seekbackward', (d) => {
      const offset = d.seekOffset || 10;
      p().seek(Math.max(0, p().currentTime - offset));
    });
    safeSet('seekforward', (d) => {
      const offset = d.seekOffset || 10;
      const max = p().duration || 9999;
      p().seek(Math.min(max, p().currentTime + offset));
    });
  }, []);

  const ytContainerClass = usingYoutubeVideo
    ? 'fixed inset-x-0 top-[76px] z-[60] mx-auto w-full max-w-[460px] px-5 transition-all duration-300'
    : 'pointer-events-none fixed -left-[9999px] top-0 h-[180px] w-[180px] opacity-0';

  return (
    <>
      <audio
        ref={audioRef}
        preload="auto"
        playsInline
        onLoadStart={() => {
          if (!usingYoutubeVideo) usePlayer.getState().setResolvingFull(true);
        }}
        onCanPlay={(e) => {
          if (usingYoutubeVideo) return;
          usePlayer.getState().setResolvingFull(false);
          usePlayer.getState().setPlaybackError(null);
          if (handoffSeekRef.current != null && handoffSeekRef.current > 0.5) {
            const target = handoffSeekRef.current;
            handoffSeekRef.current = null;
            try {
              e.currentTarget.currentTime = target;
            } catch {
              /* ignore */
            }
          }
        }}
        onPlaying={() => {
          if (usingYoutubeVideo) return;
          const st = usePlayer.getState();
          st.setResolvingFull(false);
          st.setPlaybackError(null);
          st.resetAutoSkip();
          if (skipTimerRef.current) {
            clearTimeout(skipTimerRef.current);
            skipTimerRef.current = null;
          }
          lastProgressRef.current = { time: audioRef.current?.currentTime ?? 0, at: Date.now() };
          if (!st.playing) st.setPlaying(true);

          // Record listening history (powers the personalized "Для тебя" recommendations)
          const cur = st.currentTrack();
          if (cur && historyLoggedRef.current !== cur.id) {
            historyLoggedRef.current = cur.id;
            useLibrary.getState().addHistory(cur);
          }
        }}
        onWaiting={() => {
          if (!usingYoutubeVideo) usePlayer.getState().setResolvingFull(true);
        }}
        onTimeUpdate={(e) => {
          if (usingYoutubeVideo) return;
          const a = e.currentTarget;
          const st = usePlayer.getState();
          const dur = Number.isFinite(a.duration) && a.duration > 0 ? a.duration : st.duration;
          st.setTime(a.currentTime, dur);

          const now = Date.now();
          if (
            dur > 0 &&
            now - lastPositionUpdateRef.current >= 1000 &&
            'mediaSession' in navigator &&
            'setPositionState' in navigator.mediaSession
          ) {
            lastPositionUpdateRef.current = now;
            try {
              navigator.mediaSession.setPositionState({
                duration: dur,
                playbackRate: a.playbackRate || 1,
                position: Math.min(Math.max(0, a.currentTime), dur),
              });
            } catch {
              /* ignore */
            }
          }
        }}
        onLoadedMetadata={(e) => {
          if (usingYoutubeVideo) return;
          const a = e.currentTarget;
          const dur = Number.isFinite(a.duration) ? a.duration : 0;
          if (handoffSeekRef.current != null && handoffSeekRef.current > 0.5 && (dur === 0 || handoffSeekRef.current < dur)) {
            const target = handoffSeekRef.current;
            handoffSeekRef.current = null;
            try {
              a.currentTime = target;
            } catch {
              /* ignore */
            }
          }
          usePlayer.getState().setTime(a.currentTime, dur);
        }}
        onPause={(e) => {
          if (usingYoutubeVideo) return;
          const a = e.currentTarget;
          if (!a.ended && !a.error) {
            usePlayer.getState().setPlaying(false);
          }
        }}
        onEnded={() => {
          if (usingYoutubeVideo) return;
          const st = usePlayer.getState();
          if (st.repeat === 'one') {
            const a = audioRef.current;
            if (a) {
              a.currentTime = 0;
              a.play().catch(() => st.setPlaying(false));
            }
          } else {
            st.next();
          }
        }}
        onError={() => {
          if (usingYoutubeVideo) return;
          // Never stop the queue — skip the unplayable track and keep the music going
          autoSkipBrokenTrack('Трек недоступен — переключаю дальше');
        }}
        onStalled={() => {
          if (!usingYoutubeVideo && usePlayer.getState().playing) playAudioSafely();
        }}
      />

      {/* Optional Foreground-Only Video Clip Stage (when user taps «Клип» inside FullPlayer) */}
      <div aria-label="Видеоклип" className={ytContainerClass}>
        <div className="overflow-hidden rounded-2xl border border-white/15 bg-black shadow-2xl shadow-black/80">
          <div className="aspect-video w-full bg-black">
            <div ref={ytMountRef} className="h-full w-full" />
          </div>
        </div>
      </div>
    </>
  );
}
