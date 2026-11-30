'use client';

import { useEffect, useRef } from 'react';
import { useLibrary, usePlayer } from '@/store/app';
import { tunnelImageUrl } from '@/lib/region';
import { idbGetTrack } from '@/lib/idb';
import type { Track } from '@/lib/types';
import { useAxios } from '@/lib/axios';

type AudioEngineProps = {
  /** Track ID to start playing */
  initialTrackId?: string;
};

/**
 * Uninterruptible Background & Screen-Off Native Audio Engine:
 * - 100% of tracks play natively through HTML5 <audio> (/api/stream/[id] standard M4A / MP3 / Live Radio / Offline Blob)
 * - Continues playing when minimizing/exiting the app or locking/turning off the phone screen on Android & iPhone
 * - Synchronous track transitions + server-side next-track pre-warming keep OS background audio sessions alive across the entire queue
 */
export function AudioEngine({ initialTrackId }: AudioEngineProps = {}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const loadedAudioKeyRef = useRef<string | undefined>(undefined);
  const handoffSeekRef = useRef<number | null>(null);
  const lastPositionUpdateRef = useRef<number>(0);
  const historyLoggedRef = useRef<string | null>(null);
  const requestSeqRef = useRef(0);
  const skipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ———————————————————————— Primary Native HTML5 <audio> Controller ————————————————————————
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    // Hard stop before starting any new track or on Pause
    audio.pause();
    audio.currentTime = 0;
    audio.removeAttribute('src');
    audio.load();
    objectUrlRef.current = null;
    loadedAudioKeyRef.current = undefined;
    handoffSeekRef.current = null;

    if (!id || !current) {
      audio.pause();
      return;
    }

    // For native audio tracks, directly request /api/stream?artist=...&title=...&ytId=...
    // and set the returned URL as the audio source
    usePlayer.getState().setResolvingFull(true);
    lastPositionRef.current = { time: 0, at: Date.now() };

    // Request the server stream route to get the direct audio URL
    const seqBeforeFetch = requestSeqRef.current;
    requestSeqRef.current += 1;

    fetch(`/api/stream?artist=${encodeURIComponent(track.artist)}&title=${encodeURIComponent(track.title)}&ytId=${track.youtubeId ?? ''}`, {
      method: 'GET',
    })
      .then((r) => {
        if (!r.ok) throw new Error(`Stream request failed: ${r.status}`);
        return r.json();
      })
      .then((data: { url: string; duration: number; videoId: string }) => {
        // Stale response protection: if the seq has already been incremented by a new track change,
        // this response is outdated and should be ignored
        if (requestSeqRef.current !== seqBeforeFetch + 1) return;

        if (data && data.url) {
          // Set the direct audio URL from the server response
          audio.src = data.url;
          audio.duration = data.duration;
          // Store videoId for reference
          // Track handoff seek position if needed
          handoffSeekRef.current = null;

          if (usePlayer.getState().playing) {
            audio.play().catch(() => {});
          }
        }
      })
      .catch((err) => {
        console.error('Failed to resolve audio stream:', err);
        // Fallback: try the default /api/stream/[id] route
        const fallbackUrl = `/api/stream/${encodeURIComponent(current?.id ?? '')}`;
        audio.src = fallbackUrl;
        audio.load();
        if (usePlayer.getState().playing) {
          audio.play().catch(() => {});
        }
      });

    return () => {
      // Cleanup on unmount
      audio.pause();
      audio.currentTime = 0;
      audio.removeAttribute('src');
      audio.load();
    };
  }, [id, current, playing, streamNonce]);

  // Track progress and update MediaSession
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !playing || !id) return;

    const handleTimeUpdate = () => {
      const st = usePlayer.getState();
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : st.duration;
      st.setTime(audio.currentTime, dur);

      const now = Date.now();
      if (dur > 0 && now - lastPositionUpdateRef.current >= 1000 && 'mediaSession' in navigator && 'setPositionState' in navigator.mediaSession) {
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

    audio.addEventListener('timeupdate', handleTimeUpdate);
    return () => {
      audio.removeEventListener('timeupdate', handleTimeUpdate);
    };
  // Background watchdog: revives a stalled/paused stream and auto-skips tracks that never start
  useEffect(() => {
    const timer = window.setInterval(() => {
      const st = usePlayer.getState();
      const audio = audioRef.current;
      if (!audio || !st.playing || st.index < 0) return;
      if (st.videoViewMode === 'video' && st.expanded && !document.hidden) return;

      if (audio.error) {
        // Auto-skip broken track
        const cur = usePlayer.getState();
        if (cur.queue.length > 1) cur.next({ auto: true, failed: true });
        else cur.setPlaying(false);
        return;
      }

      if (audio.paused && !audio.ended) {
        audio.play().catch(() => {});
        return;
      }

      const now = Date.now();
      const progressed = Math.abs(audio.currentTime - lastPositionUpdateRef.current.time) > 0.25;
      if (progressed) {
        lastPositionUpdateRef.current = { time: audio.currentTime, at: now };
        return;
      }

      // No progress for 22s while "playing" -> stream is dead, move to the next track
      if (now - lastPositionUpdateRef.current.at > 22_000) {
        lastPositionUpdateRef.current = { time: audio.currentTime, at: now };
        const cur = usePlayer.getState();
        if (cur.queue.length > 1) cur.next({ auto: true, failed: true });
        else cur.setPlaying(false);
      }
    }, 4000);

    return () => {
      window.clearInterval(timer);
      if (skipTimerRef.current) clearTimeout(skipTimerRef.current);
    };
  }, []);
  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume;
  }, [volume]);
  useEffect(() => {
    if (pendingSeek == null) return;
    if (audioRef.current) {
      try {
        audioRef.current.currentTime = pendingSeek;
      } catch {
        handoffSeekRef.current = pendingSeek;
      }
    }
    usePlayer.getState().clearSeek();
  }, [pendingSeek]);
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
  // MediaSession action handlers (lock-screen controls)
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
}
  }, [current])
  return <audio ref={audioRef} preload="auto" playsInline />;
};