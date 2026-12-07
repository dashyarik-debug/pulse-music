'use client';

import { useEffect, useRef } from 'react';
import { usePlayer } from '@/store/app';
import { tunnelImageUrl } from '@/lib/region';
import { idbGetTrack } from '@/lib/idb';

type AudioEngineProps = {
  /** Track ID to start playing */
  initialTrackId?: string;
};

/**
 * Uninterruptible Background & Screen-Off Native Audio Engine:
 * - Plays tracks natively through HTML5 <audio> (/api/stream)
 * - Continues playing when minimizing/exiting the app or locking/turning off the phone screen on Android & iPhone
 * - Syncs with OS lock-screen controls via MediaSession API
 */
export function AudioEngine({ initialTrackId }: AudioEngineProps = {}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const handoffSeekRef = useRef<number | null>(null);
  const lastPositionUpdateRef = useRef<number>(0);
  const stallCheckRef = useRef<{ time: number; at: number }>({ time: 0, at: Date.now() });
  const requestSeqRef = useRef(0);

  // Pull current playback state from Zustand store
  const queue = usePlayer((s) => s.queue);
  const index = usePlayer((s) => s.index);
  const playing = usePlayer((s) => s.playing);
  const volume = usePlayer((s) => s.volume);
  const pendingSeek = usePlayer((s) => s.pendingSeek);
  const streamNonce = usePlayer((s) => s.streamNonce);

  const track = index >= 0 && index < queue.length ? queue[index] : undefined;
  const activeTrackId = track?.id ?? initialTrackId;

  // ———————————————————————— 1. Primary Native HTML5 <audio> Loader ————————————————————————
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
    handoffSeekRef.current = null;
    stallCheckRef.current = { time: 0, at: Date.now() };

    if (!activeTrackId) return;

    const seqBeforeFetch = requestSeqRef.current;
    requestSeqRef.current += 1;
    let cancelled = false;

    const startAudio = async () => {
          
      try {
        // 1. Check offline track in IndexedDB first
        const offlineBlob = await idbGetTrack(activeTrackId).catch(() => null);
        if (cancelled || requestSeqRef.current !== seqBeforeFetch + 1) return;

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

        // 2. Resolve studio version via /api/yt-id first
        const ytParams = new URLSearchParams({
          trackId: activeTrackId,
          title: track?.title || '',
        });
        if (track?.artist) ytParams.set('artist', track.artist);
        if (track?.duration) ytParams.set('duration', String(track.duration));

        let resolvedYtId = '';
        try {
          const ytRes = await fetch(`/api/yt-id?${ytParams.toString()}`);
          if (ytRes.ok) {
            const ytData = (await ytRes.json()) as {
              youtubeId?: string | null;
              directAudioUrl?: string | null;
            };
            if (cancelled || requestSeqRef.current !== seqBeforeFetch + 1) return;

            if (ytData.directAudioUrl) {
              audio.src = ytData.directAudioUrl;
              audio.load();
              if (usePlayer.getState().playing) {
                await audio.play().catch(() => {});
              }
              return;
            }
            if (ytData.youtubeId) {
              resolvedYtId = ytData.youtubeId;
            }
          }
        } catch {
          // Fall back to /api/stream search if /api/yt-id fails
        }

        // 3. Request full-length audio stream from /api/stream
        const streamParams = new URLSearchParams();
        if (resolvedYtId) streamParams.set('ytId', resolvedYtId);
        if (track?.artist) streamParams.set('artist', track.artist);
        if (track?.title) streamParams.set('title', track.title);

        const res = await fetch(`/api/stream?${streamParams.toString()}`);
        if (cancelled || requestSeqRef.current !== seqBeforeFetch + 1) return;
        if (!res.ok) throw new Error(`Stream request failed: ${res.status}`);

        const data = (await res.json()) as { url?: string; duration?: number };
        if (cancelled || requestSeqRef.current !== seqBeforeFetch + 1) return;

        if (data?.url) {
          audio.src = data.url;
          audio.load();
          if (usePlayer.getState().playing) {
            await audio.play().catch(() => {});
          }
        } else {
          throw new Error('No stream URL returned');
        }
            } catch (err) {
        if (cancelled) return;
        console.error('Failed to resolve audio stream:', err);
        const cur = usePlayer.getState();
        if (cur.queue.length > 1) {
          cur.next({ auto: true, failed: true });
        } else {
          cur.setPlaying(false);
        }
      }
    };


    startAudio();

    return () => {
      cancelled = true;
      audio.pause();
    };
  }, [activeTrackId, track?.artist, track?.title, track?.duration, streamNonce]);

  // ———————————————————————— 2. Play / Pause Sync ————————————————————————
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

  // ———————————————————————— 3. Volume & Seek Sync ————————————————————————
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = Math.min(1, Math.max(0, volume));
    }
  }, [volume]);

  useEffect(() => {
    if (pendingSeek == null) return;
    const audio = audioRef.current;
    if (audio && Number.isFinite(pendingSeek)) {
      try {
        audio.currentTime = pendingSeek;
      } catch {
        handoffSeekRef.current = pendingSeek;
      }
    }
    
  }, [pendingSeek]);

  // ———————————————————————— 4. Progress, Track End & MediaSession (iOS/Android Lock Screen) ————————————————————————
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const handleLoadedMetadata = () => {
      if (handoffSeekRef.current != null) {
        try {
          audio.currentTime = handoffSeekRef.current;
        } catch {
          /* ignore */
        }
        handoffSeekRef.current = null;
      }
    };

    const handleTimeUpdate = () => {
      const st = usePlayer.getState();
      const dur =
        Number.isFinite(audio.duration) && audio.duration > 0
          ? audio.duration
          : track?.duration || st.duration || 0;

     
             (st as any).setTime?.(audio.currentTime, dur);

     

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
            playbackRate: audio.playbackRate || 1,
            position: Math.min(Math.max(0, audio.currentTime), dur),
          });
        } catch {
          /* ignore */
        }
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

    audio.addEventListener('loadedmetadata', handleLoadedMetadata);
    audio.addEventListener('timeupdate', handleTimeUpdate);
    audio.addEventListener('ended', handleEnded);

    return () => {
      audio.removeEventListener('loadedmetadata', handleLoadedMetadata);
      audio.removeEventListener('timeupdate', handleTimeUpdate);
      audio.removeEventListener('ended', handleEnded);
    };
  }, [track?.duration]);

  // ———————————————————————— 5. OS Lock Screen Metadata & Hardware Controls ————————————————————————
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

    const handlers: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
      ['play', () => usePlayer.getState().setPlaying(true)],
      ['pause', () => usePlayer.getState().setPlaying(false)],
      ['previoustrack', () => usePlayer.getState().prev()],
      ['nexttrack', () => usePlayer.getState().next()],
      [
        'seekto',
        (details) => {
          if (details.seekTime != null && audioRef.current) {
            audioRef.current.currentTime = details.seekTime;
          }
        },
      ],
    ];

    for (const [action, handler] of handlers) {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch {
        /* ignore unsupported actions */
      }
    }
  }, [track]);

  // ———————————————————————— 6. Background Watchdog (auto-skip stalled streams) ————————————————————————
  useEffect(() => {
    const timer = window.setInterval(() => {
      const st = usePlayer.getState();
      const audio = audioRef.current;
      if (!audio || !st.playing || st.index < 0) return;

      if (audio.error) {
        if (st.queue.length > 1) st.next({ auto: true, failed: true });
        else st.setPlaying(false);
        return;
      }

      if (audio.paused && !audio.ended && audio.src) {
        audio.play().catch(() => {});
        return;
      }

      const now = Date.now();
      const progressed = Math.abs(audio.currentTime - stallCheckRef.current.time) > 0.25;
      if (progressed) {
        stallCheckRef.current = { time: audio.currentTime, at: now };
        return;
      }

      if (now - stallCheckRef.current.at > 22_000) {
        stallCheckRef.current = { time: audio.currentTime, at: now };
        if (st.queue.length > 1) st.next({ auto: true, failed: true });
        else st.setPlaying(false);
      }
    }, 4000);

    return () => window.clearInterval(timer);
  }, []);

  // Hidden native <audio> element for uninterrupted iOS & Android background playback
  return <audio ref={audioRef} preload="auto" playsInline className="hidden" />;
}
