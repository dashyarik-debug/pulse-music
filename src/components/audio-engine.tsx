'use client';
import { audioSource, playableId } from '@/lib/playback';

import { fitsDuration, isAlternate } from '@/lib/studio';
import { useEffect, useRef } from 'react';
import { useLibrary, usePlayer } from '@/store/app';
import { useTurbo } from '@/store/turbo';
import { tunnelImageUrl } from '@/lib/region';
import { idbGetTrack } from '@/lib/idb';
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
        },
      ) => YTPlayerInstance;
      PlayerState?: { ENDED: number; PLAYING: number; PAUSED: number; BUFFERING: number };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

const state = usePlayer.getState;
let iframeAPI: Promise<void> | undefined;
function loadAPI() {
  if (window.YT?.Player) return Promise.resolve();
  if (!iframeAPI)
    iframeAPI = new Promise<void>((resolve, reject) => {
      const tag = document.createElement('script');
      const fail = () => {
        clearTimeout(timer);
        tag.remove();
        iframeAPI = undefined;
        reject(new Error('iframe'));
      };
      const timer = setTimeout(fail, 9000);
      tag.onerror = fail;
      window.onYouTubeIframeAPIReady = () => {
        clearTimeout(timer);
        resolve();
      };
      tag.src = 'https://www.youtube.com/iframe_api';
      document.head.appendChild(tag);
    });
  return iframeAPI;
}
function query(track: Track) {
  const params = new URLSearchParams({
    id: track.id,
    artist: track.artist,
    title: track.title,
    duration: String(track.duration || 0),
  });
  if (track.isrc) params.set('isrc', track.isrc);
  return params;
}
function stream(track: Track, extra = '') {
  return (
    audioSource(track, !!extra) ?? '/api/stream/' + encodeURIComponent(track.id) + '?' + query(track) + extra
  );
}
const catalog = (song: Track) => /^(it|dz)_/.test(song.id);
function inVideo() {
  const s = state();
  return (
    s.expanded &&
    s.videoViewMode === 'video' &&
    !!s.activeYoutubeId &&
    !document.hidden &&
    !useTurbo.getState().enabled
  );
}
function finish() {
  const s = state();
  if (s.repeat === 'one') {
    s.seek(0);
    s.setPlaying(true);
  } else s.next({ auto: true });
}
function pausedWith(message: string) {
  usePlayer.setState({ playing: false, resolvingFull: false, playbackError: message });
}

export function AudioEngine() {
  const ref = useRef<HTMLAudioElement>(null);
  const yt = useRef<YTPlayerInstance | null>(null);
  const track = usePlayer((s) => s.queue[s.index]);
  const video = usePlayer((s) => (s.expanded && s.videoViewMode === 'video' ? s.activeYoutubeId : null));
  const tunnel = useTurbo((s) => s.enabled);
  const next = usePlayer((s) => {
    if (s.index < 0 || !s.playing || s.repeat === 'one') return;
    const index = s.shuffle
      ? s.shuffleOrder[s.shufflePos + 1]
      : s.index + 1 < s.queue.length
        ? s.index + 1
        : s.repeat === 'all'
          ? 0
          : -1;
    return s.queue[index];
  });
  useEffect(() => {
    void useLibrary.getState().hydrateCloudLikes();
    const audio = ref.current!;
    const session = navigator.mediaSession;
    const audioSession = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    try {
      if (audioSession) audioSession.type = 'playback';
    } catch {
      /* optional */
    }
    let generation = 0,
      lastProgress = 0,
      lastPosition = 0,
      retry = 0;
    let objectURL = '',
      logged = false,
      broken = false,
      sourceReady = false;

    let resume = 0;
    const revoke = () => {
      if (objectURL) URL.revokeObjectURL(objectURL);
      objectURL = '';
    };
    const failure = () => {
      if (inVideo()) {
        broken = true;
        return;
      }
      if (!state().playing || broken) return;
      broken = true;
      audio.pause();
      if (!navigator.onLine) {
        pausedWith('Нет сети. Открой скачанные треки.');
        return;
      }
      const song = state().currentTrack();
      if (song && playableId(song) && retry === 0 && !objectURL && audio.src !== stream(song, '&retry=1')) {
        retry++;
        resume = state().currentTime;
        connect(stream(song, '&retry=1'));
        return;
      }
      pausedWith(
        song && catalog(song)
          ? 'Нет доступной записи. Добавь свой аудиофайл.'
          : 'Аудио недоступно. Нажми ▶ для повтора.',
      );
    };
    const play = () => {
      if (!state().playing || !sourceReady || inVideo()) return;
      const ticket = generation;
      audio.play().catch((error) => {
        if (ticket !== generation || !state().playing || inVideo() || error.name === 'AbortError') return;
        if (error.name === 'NotAllowedError') pausedWith('Нажми ▶ для продолжения');
        else failure();
      });
    };
    function connect(url: string) {
      generation++;
      lastProgress = Date.now();
      sourceReady = true;
      broken = false;
      audio.src = url;
      audio.load();
      play();
    }
    function load(song?: Track) {
      const ticket = ++generation;

      sourceReady = false;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      revoke();
      broken = false;

      logged = false;
      retry = 0;
      resume = 0;
      lastProgress = Date.now();
      if (!song) {
        if (session) {
          session.metadata = null;
          session.playbackState = 'none';
        }
        return;
      }
      if (
        (catalog(song) || song.source === 'audius') &&
        (isAlternate(song.title, song.album, song.artist) || !fitsDuration(song.duration, 0))
      ) {
        broken = true;
        pausedWith('Требуется полная студийная версия');
        return;
      }
      if (song.youtubeId)
        state().setYoutubeResolution(
          song.youtubeCandidates?.length ? song.youtubeCandidates : [song.youtubeId],
        );
      if (!song.isLive && useLibrary.getState().downloads[song.id]) {
        void idbGetTrack(song.id)
          .catch(() => undefined)
          .then((blob) => {
            if (ticket !== generation) return;
            if (blob?.size) {
              objectURL = URL.createObjectURL(blob);
              connect(objectURL);
            } else if (song.id.startsWith('local_')) failure();
            else connect(stream(song));
          });
      } else if (song.id.startsWith('local_')) failure();
      else connect(stream(song));
    }
    function setVolume(value: number) {
      try {
        audio.volume = value;
        yt.current?.setVolume(Math.round(value * 100));
      } catch {
        /* hardware volume */
      }
    }
    function seek(time: number) {
      if (inVideo()) {
        yt.current?.seekTo(time, true);
        return;
      }
      resume = time;
      if (audio.readyState > 0) {
        try {
          audio.currentTime = time;
          resume = 0;
        } catch {
          /* wait for metadata */
        }
      }
    }
    function metadata() {
      if (inVideo() || !sourceReady || broken) return;
      const song = state().currentTrack();
      if (!song || song.isLive) return;
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        if ((catalog(song) || song.source === 'audius') && !fitsDuration(audio.duration, song.duration)) {
          failure();
          return;
        }
        if (resume > 0) seek(resume);
        state().setTime(audio.currentTime, audio.duration);
      }
    }
    function report() {
      if (inVideo() || broken || !sourceReady || audio.paused) return;
      lastProgress = Date.now();
      const duration = Number.isFinite(audio.duration) ? audio.duration : state().duration;
      state().setTime(audio.currentTime, duration);
      if (session && duration > 0 && lastProgress - lastPosition >= 1000) {
        lastPosition = lastProgress;
        try {
          session.setPositionState({
            duration,
            position: Math.min(duration, audio.currentTime),
            playbackRate: audio.playbackRate,
          });
        } catch {}
      }
    }
    audio.onloadedmetadata = audio.ondurationchange = metadata;
    audio.ontimeupdate = report;
    audio.onerror = () => {
      if (audio.error && sourceReady && !broken) failure();
    };
    audio.onplaying = () => {
      if (audio.paused || !sourceReady) return;
      if (inVideo() || broken || !state().playing) {
        audio.pause();
        return;
      }
      lastProgress = Date.now();
      usePlayer.setState({ resolvingFull: false, playbackError: null, autoSkipCount: 0 });
      const song = state().currentTrack();
      if (song && !logged) {
        logged = true;
        useLibrary.getState().addHistory(song);
      }
    };
    audio.onwaiting = () => {
      if (!inVideo() && state().playing) state().setResolvingFull(true);
    };
    audio.onpause = () => {
      if (
        audio.paused &&
        !audio.error &&
        !audio.ended &&
        !broken &&
        sourceReady &&
        !inVideo() &&
        state().playing &&
        !state().resolvingFull
      )
        state().setPlaying(false);
    };
    audio.onended = () => {
      if (!audio.ended || inVideo() || broken) return;
      const song = state().currentTrack();
      if (
        song &&
        (catalog(song) || song.source === 'audius') &&
        !fitsDuration(audio.currentTime, song.duration)
      )
        return failure();
      if (state().repeat === 'one') {
        audio.currentTime = 0;
        play();
      } else finish();
    };
    const unsubscribe = usePlayer.subscribe((s, old) => {
      const song = s.queue[s.index];
      const changed = s.streamNonce !== old.streamNonce || song?.id !== old.queue[old.index]?.id;
      if (changed) load(song);
      if (s.volume !== old.volume) setVolume(s.volume);
      if (s.pendingSeek !== null && s.pendingSeek !== old.pendingSeek) {
        seek(s.pendingSeek);
        s.clearSeek();
      }
      if (!song) return;
      if (s.playing && !old.playing && !changed && !broken && !audio.error && s.playbackError)
        s.setPlaybackError(null);
      if (!changed && (old.videoViewMode !== s.videoViewMode || old.playing !== s.playing)) {
        const videoMode = inVideo();
        if (videoMode || !s.playing) audio.pause();
        if (videoMode) {
          if (s.playing) yt.current?.playVideo();
          else yt.current?.pauseVideo();
        } else if (s.playing) {
          lastProgress = Date.now();
          if (broken || audio.error) {
            if (old.videoViewMode === 'video') {
              resume = s.currentTime;
              connect(stream(song, '&retry=1'));
            } else {
              state().bumpStreamNonce();
              return;
            }
          } else {
            if (old.videoViewMode === 'video') seek(s.currentTime);
            play();
          }
        }
        if (!s.playing && s.resolvingFull) s.setResolvingFull(false);
      }
      if (session && (changed || s.playing !== old.playing)) {
        try {
          session.playbackState = state().playing ? 'playing' : 'paused';
        } catch {}
      }
    });
    const check = () => {
      if (!state().playing || inVideo()) return;
      const song = state().currentTrack();
      if (!song) return;
      const delay = Date.now() - lastProgress;
      if (broken) return;
      if (
        !logged &&
        delay > 4200 &&
        !retry &&
        !objectURL &&
        playableId(song) &&
        audio.src !== stream(song, '&retry=1')
      ) {
        retry++;
        connect(stream(song, '&retry=1'));
        return;
      }
      if (logged && delay > 14000 && retry === 0 && !objectURL) {
        retry++;
        resume = state().currentTime;
        connect(stream(song, '&retry=1'));
      } else if (delay > (logged ? 18000 : 11000)) failure();
    };
    const watchdog = window.setInterval(check, 1200);
    const online = () => {
      if (broken && state().playbackError?.startsWith('Нет сети.')) state().setPlaying(true);
    };
    window.addEventListener('online', online);
    const visibility = () => {
      if (document.hidden && state().videoViewMode === 'video') {
        state().setPlaying(false);
        state().setVideoViewMode('cover');
      }
      if (!document.hidden && state().playing && !inVideo()) check();
    };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pageshow', visibility);
    const actions: Partial<Record<MediaSessionAction, MediaSessionActionHandler>> = {
      play: () => state().setPlaying(true),
      pause: () => state().setPlaying(false),
      stop: () => state().stop(),
      previoustrack: () => state().prev(),
      nexttrack: () => state().next(),
      seekto: (d) => state().seek(d.seekTime ?? 0),
      seekbackward: (d) => state().seek(state().currentTime - (d.seekOffset ?? 10)),
      seekforward: (d) => state().seek(state().currentTime + (d.seekOffset ?? 10)),
    };
    const bind = (clear = false) => {
      for (const action of Object.keys(actions) as MediaSessionAction[]) {
        try {
          session?.setActionHandler(action, clear ? null : actions[action]!);
        } catch {}
      }
    };
    bind();
    // Desktop keyboards without media keys. Never intercept typing or native controls.
    const onKey = (e: KeyboardEvent) => {
      if (
        !state().currentTrack() ||
        e.repeat ||
        e.defaultPrevented ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        (e.target instanceof Element &&
          e.target.closest('button,a,input,select,textarea,[contenteditable],[role=button]'))
      )
        return;
      if (e.code === 'Space') {
        e.preventDefault();
        state().togglePlay();
      } else if (e.shiftKey && e.code === 'ArrowRight') {
        e.preventDefault();
        state().next();
      } else if (e.shiftKey && e.code === 'ArrowLeft') {
        e.preventDefault();
        state().prev();
      }
    };
    window.addEventListener('keydown', onKey);
    setVolume(state().volume);
    if (state().currentTrack()) load(state().currentTrack());
    return () => {
      generation++;

      unsubscribe();
      bind(true);
      window.removeEventListener('keydown', onKey);
      clearInterval(watchdog);
      window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pageshow', visibility);
      audio.onpause =
        audio.onplaying =
        audio.onwaiting =
        audio.onended =
        audio.onerror =
        audio.ontimeupdate =
        audio.ondurationchange =
        audio.onloadedmetadata =
          null;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      revoke();
    };
  }, []);
  useEffect(() => {
    if (!track || !navigator.mediaSession) return;
    const raw = track.artworkLarge || track.artwork;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: track.album || 'Pulse',
        artwork: [{ src: (raw && tunnelImageUrl(raw)) || '/icons/icon-512.png' }],
      });
      navigator.mediaSession.setPositionState?.();
    } catch {}
  }, [track]);
  useEffect(() => {
    if (
      !next ||
      next.id === track?.id ||
      !navigator.onLine ||
      next.isLive ||
      useLibrary.getState().downloads[next.id] ||
      (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
    )
      return;
    const url = audioSource(next);
    if (!url || !playableId(next)) return;
    const probe = new Audio();
    const timer = setTimeout(() => {
      if (document.hidden || inVideo() || !state().playing || state().resolvingFull) return;
      probe.preload = 'metadata';
      probe.src = url;
    }, 2200);
    return () => {
      clearTimeout(timer);
      probe.removeAttribute('src');
      probe.load();
    };
  }, [next, track?.id]);

  useEffect(() => {
    if (!video || !track) return;
    if (tunnel) {
      state().setVideoViewMode('cover');
      return;
    }
    const mount = document.getElementById('video-slot');
    if (!mount) return;
    let closed = false,
      recorded = false;
    let stamp = Date.now(),
      position = state().currentTime;
    const fail = () => {
      if (closed || state().activeYoutubeId !== video) return;
      if (state().tryNextYoutubeCandidate()) return;
      state().setVideoViewMode('cover');
    };
    const timer = setInterval(() => {
      if (closed || !state().playing) return;
      const now = yt.current?.getCurrentTime() || 0;
      const duration = yt.current?.getDuration() || 0;
      if (duration && !fitsDuration(duration, track.duration)) return fail();
      if (now > 0 && now !== position) {
        position = now;
        stamp = Date.now();
        state().setTime(now, duration);
      } else if (Date.now() - stamp > 16000) fail();
    }, 500);
    let player: YTPlayerInstance | undefined;
    void loadAPI()
      .then(() => {
        if (closed || !window.YT) return;
        const child = document.createElement('div');
        mount.replaceChildren(child);
        player = new window.YT.Player(child, {
          videoId: video,
          width: '100%',
          height: '100%',
          playerVars: {
            playsinline: 1,
            start: Math.floor(state().currentTime),
            origin: location.origin,
            rel: 0,
          },
          events: {
            onReady: (e) => {
              if (closed) return;
              yt.current = e.target;
              e.target.setVolume(Math.round(state().volume * 100));
              if (state().playing) e.target.playVideo();
            },
            onError: fail,
            onStateChange: (e) => {
              if (closed || !inVideo()) return;
              if (e.data === 0) {
                if (state().repeat === 'one') {
                  e.target.seekTo(0, true);
                  e.target.playVideo();
                } else finish();
              }
              if (e.data === 1) {
                stamp = Date.now();
                usePlayer.setState({ playing: true, resolvingFull: false, playbackError: null });
                if (!recorded) {
                  recorded = true;
                  useLibrary.getState().addHistory(track);
                }
              }
              if (e.data === 2) state().setPlaying(false);
            },
          },
        });
      })
      .catch(fail);
    return () => {
      closed = true;
      clearInterval(timer);
      yt.current = null;
      player?.destroy();
      mount.replaceChildren();
    };
  }, [video, track, tunnel]);
  return <audio ref={ref} playsInline preload="auto" />;
}
