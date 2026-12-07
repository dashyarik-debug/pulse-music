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

export function AudioEngine({ initialTrackId }: AudioEngineProps = {}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const ytContainerRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<any>(null);
  const modeRef = useRef<'native' | 'youtube'>('native');
  const objectUrlRef = useRef<string | null>(null);
  const lastPositionUpdateRef = useRef<number>(0);
  const requestSeqRef = useRef(0);

  const queue = usePlayer((s) => s.queue);
  const index = usePlayer((s) => s.index);
  const playing = usePlayer((s) => s.playing);
  const volume = usePlayer((s) => s.volume);
  const pendingSeek = usePlayer((s) => s.pendingSeek);
  const streamNonce = usePlayer((s) => s.streamNonce);

  const track = index >= 0 && index < queue.length ? queue[index] : undefined;
  const activeTrackId = track?.id ?? initialTrackId;

  const stopAll = () => {
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.currentTime = 0;
      audio.removeAttribute('src');
      audio.load();
    }
    if (ytPlayerRef.current?.stopVideo) {
      try {
        ytPlayerRef.current.stopVideo();
      } catch {}
    }
  };

  const playYouTube = (videoId: string) => {
    modeRef.current = 'youtube';
    const initPlayer = () => {
      if (!ytContainerRef.current) return;
      if (ytPlayerRef.current?.loadVideoById) {
        ytPlayerRef.current.setVolume(Math.round(usePlayer.getState().volume * 100));
        ytPlayerRef.current.loadVideoById(videoId);
        if (!usePlayer.getState().playing) ytPlayerRef.current.pauseVideo();
        return;
      }
      ytPlayerRef.current = new window.YT.Player(ytContainerRef.current, {
        height: '1',
        width: '1',
        videoId,
        playerVars: { autoplay: 1, controls: 0, playsinline: 1, rel: 0 },
        events: {
          onReady: (e: any) => {
            e.target.setVolume(Math.round(usePlayer.getState().volume * 100));
            if (usePlayer.getState().playing) e.target.playVideo();
          },
          onStateChange: (e: any) => {
            if (e.data === 0) {
              const st = usePlayer.getState();
              if ((st as any).repeat === 'one' || (st as any).repeatMode === 'one') {
                e.target.seekTo(0);
                e.target.playVideo();
              } else {
                st.next({ auto: true });
              }
            }
          },
          onError: () => {
            const st = usePlayer.getState();
            if (st.queue.length > 1) st.next({ auto: true, failed: true });
            else st.setPlaying(false);
          },
        },
      });
    };

    if (window.YT?.Player) {
      initPlayer();
    } else {
      if (!document.querySelector('script[src*="https://youtube.com"]')) {
        const tag = document.createElement('script');
        tag.src = 'https://youtube.com' + '/iframe_api';
        document.head.appendChild(tag);
      }
      const prevReady = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        prevReady?.();
        initPlayer();
      };
    }
  };
  useEffect(() => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    stopAll();
    if (!activeTrackId) return;

    const seq = ++requestSeqRef.current;
    let cancelled = false;

    const startAudio = async () => {
      try {
        const offlineBlob = await idbGetTrack(activeTrackId).catch(() => null);
        if (cancelled || requestSeqRef.current !== seq) return;

        if (offlineBlob instanceof Blob && audioRef.current) {
          modeRef.current = 'native';
          const url = URL.createObjectURL(offlineBlob);
          objectUrlRef.current = url;
          audioRef.current.src = url;
          audioRef.current.load();
          if (usePlayer.getState().playing) await audioRef.current.play().catch(() => {});
          return;
        }

        const ytParams = new URLSearchParams({ trackId: activeTrackId, title: track?.title || '' });
        if (track?.artist) ytParams.set('artist', track.artist);
        if (track?.duration) ytParams.set('duration', String(track.duration));

        let resolvedYtId = '';
        let directUrl = '';
        try {
          const ytRes = await fetch(`/api/yt-id?${ytParams.toString()}`);
          if (ytRes.ok) {
            const ytData = (await ytRes.json()) as { youtubeId?: string; directAudioUrl?: string };
            if (cancelled || requestSeqRef.current !== seq) return;
            directUrl = ytData.directAudioUrl || '';
            resolvedYtId = ytData.youtubeId || '';
          }
        } catch {}

        if (directUrl && audioRef.current) {
          modeRef.current = 'native';
          audioRef.current.src = directUrl;
          audioRef.current.load();
          if (usePlayer.getState().playing) await audioRef.current.play().catch(() => {});
          return;
        }

        const streamParams = new URLSearchParams();
        if (resolvedYtId) streamParams.set('ytId', resolvedYtId);
        if (track?.artist) streamParams.set('artist', track.artist);
        if (track?.title) streamParams.set('title', track.title);

        const res = await fetch(`/api/stream?${streamParams.toString()}`);
        if (cancelled || requestSeqRef.current !== seq) return;

        if (res.ok && audioRef.current) {
          const data = (await res.json()) as { url?: string };
          if (data?.url) {
            modeRef.current = 'native';
            audioRef.current.src = data.url;
            audioRef.current.load();
            if (usePlayer.getState().playing) await audioRef.current.play().catch(() => {});
            return;
          }
        }

        if (resolvedYtId) {
          playYouTube(resolvedYtId);
          return;
        }

        throw new Error('No playable source found');
      } catch (err) {
        if (cancelled) return;
        console.error('Playback error:', err);
        const cur = usePlayer.getState();
        if (cur.queue.length > 1) cur.next({ auto: true, failed: true });
        else cur.setPlaying(false);
      }
    };

    startAudio();
    return () => {
      cancelled = true;
      stopAll();
    };
  }, [activeTrackId, track?.artist, track?.title, track?.duration, streamNonce]);

  useEffect(() => {
    if (!activeTrackId) return;
    if (modeRef.current === 'youtube' && ytPlayerRef.current) {
      try {
        if (playing) ytPlayerRef.current.playVideo?.();
        else ytPlayerRef.current.pauseVideo?.();
      } catch {}
    } else if (audioRef.current) {
      if (playing && audioRef.current.src && audioRef.current.paused) audioRef.current.play().catch(() => {});
      else if (!playing && !audioRef.current.paused) audioRef.current.pause();
    }
  }, [playing, activeTrackId]);

  useEffect(() => {
    const v = Math.min(1, Math.max(0, volume));
    if (audioRef.current) audioRef.current.volume = v;
    if (ytPlayerRef.current?.setVolume) {
      try {
        ytPlayerRef.current.setVolume(Math.round(v * 100));
      } catch {}
    }
  }, [volume]);

  useEffect(() => {
    if (pendingSeek == null || !Number.isFinite(pendingSeek)) return;
    if (modeRef.current === 'youtube' && ytPlayerRef.current?.seekTo) {
      try {
        ytPlayerRef.current.seekTo(pendingSeek, true);
      } catch {}
    } else if (audioRef.current) {
      try {
        audioRef.current.currentTime = pendingSeek;
      } catch {}
    }
  }, [pendingSeek]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const st = usePlayer.getState();
      if (!st.playing) return;
      let cur = 0;
      let dur = track?.duration || st.duration || 0;

      if (modeRef.current === 'youtube' && ytPlayerRef.current?.getCurrentTime) {
        try {
          cur = ytPlayerRef.current.getCurrentTime() || 0;
          const ytDur = ytPlayerRef.current.getDuration?.() || 0;
          if (ytDur > 0) dur = ytDur;
        } catch {}
      } else if (audioRef.current) {
        cur = audioRef.current.currentTime || 0;
        if (Number.isFinite(audioRef.current.duration) && audioRef.current.duration > 0) {
          dur = audioRef.current.duration;
        }
      }

      (st as any).setTime?.(cur, dur);

      const now = Date.now();
      if (dur > 0 && now - lastPositionUpdateRef.current >= 1000 && 'mediaSession' in navigator) {
        lastPositionUpdateRef.current = now;
        try {
          navigator.mediaSession.setPositionState({ duration: dur, playbackRate: 1, position: Math.min(cur, dur) });
        } catch {}
      }
    }, 500);

    return () => window.clearInterval(timer);
  }, [track?.duration]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const onEnded = () => {
      const st = usePlayer.getState();
      if ((st as any).repeat === 'one' || (st as any).repeatMode === 'one') {
        audio.currentTime = 0;
        audio.play().catch(() => {});
      } else {
        st.next({ auto: true });
      }
    };
    audio.addEventListener('ended', onEnded);
    return () => audio.removeEventListener('ended', onEnded);
  }, []);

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
    navigator.mediaSession.setActionHandler('play', () => usePlayer.getState().setPlaying(true));
    navigator.mediaSession.setActionHandler('pause', () => usePlayer.getState().setPlaying(false));
    navigator.mediaSession.setActionHandler('previoustrack', () => usePlayer.getState().prev());
    navigator.mediaSession.setActionHandler('nexttrack', () => usePlayer.getState().next());
  }, [track]);

  return (
    <>
      <audio ref={audioRef} preload="auto" playsInline className="hidden" />
      <div className="fixed -left-[9999px] -top-[9999px] w-px h-px opacity-0 pointer-events-none">
        <div ref={ytContainerRef} />
      </div>
    </>
  );
}
