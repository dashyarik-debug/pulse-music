'use client';

import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type { DownloadMeta, Track } from '@/lib/types';

// ————————————————————————— Library (persisted + PostgreSQL synced) —————————————————————————

type LikedEntry = { track: Track; likedAt: number };
export type HistoryEntry = { track: Track; playedAt: number; plays: number };

type LibraryState = {
  deviceId: string;
  likes: Record<string, LikedEntry>;
  downloads: Record<string, DownloadMeta>;
  history: Record<string, HistoryEntry>;
  recentSearches: string[];
  ensureDeviceId: () => string;
  hydrateCloudLikes: () => Promise<void>;
  toggleLike: (track: Track) => boolean;
  isLiked: (id: string) => boolean;
  addDownload: (meta: DownloadMeta) => void;
  removeDownload: (id: string) => void;
  addHistory: (track: Track) => void;
  clearHistory: () => void;
  addRecentSearch: (q: string) => void;
  clearRecentSearches: () => void;
};

function makeDeviceId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `dev_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export const useLibrary = create<LibraryState>()(
  persist(
    (set, get) => ({
      deviceId: '',
      likes: {},
      downloads: {},
      history: {},
      recentSearches: [],
      ensureDeviceId: () => {
        let id = get().deviceId;
        if (!id) {
          id = makeDeviceId();
          set({ deviceId: id });
        }
        return id;
      },
      hydrateCloudLikes: async () => {
        const deviceId = get().ensureDeviceId();
        try {
          const res = await fetch(`/api/likes?deviceId=${encodeURIComponent(deviceId)}`);
          if (!res.ok) return;
          const data = (await res.json()) as { likes?: Array<{ track: Track; likedAt: number }> };
          if (!data.likes?.length) return;
          set((s) => {
            const merged = { ...s.likes };
            for (const entry of data.likes ?? []) {
              if (entry.track?.id && !merged[entry.track.id]) {
                merged[entry.track.id] = entry;
              }
            }
            return { likes: merged };
          });
        } catch {
          /* offline — local likes still work */
        }
      },
      toggleLike: (track) => {
        const deviceId = get().ensureDeviceId();
        const willBeLiked = !get().likes[track.id];
        set((s) => {
          const likes = { ...s.likes };
          if (!willBeLiked) delete likes[track.id];
          else likes[track.id] = { track, likedAt: Date.now() };
          return { likes };
        });
        fetch('/api/likes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ deviceId, track, liked: willBeLiked }),
        }).catch(() => {});
        return willBeLiked;
      },
      isLiked: (id) => !!get().likes[id],
      addDownload: (meta) => set((s) => ({ downloads: { ...s.downloads, [meta.track.id]: meta } })),
      removeDownload: (id) =>
        set((s) => {
          const downloads = { ...s.downloads };
          delete downloads[id];
          return { downloads };
        }),
      addHistory: (track) =>
        set((s) => {
          if (track.isLive) return {};
          const prev = s.history[track.id];
          const history = {
            ...s.history,
            [track.id]: {
              track,
              playedAt: Date.now(),
              plays: (prev?.plays ?? 0) + 1,
            },
          };
          // Keep only 120 most recent entries
          const entries = Object.entries(history)
            .sort((a, b) => b[1].playedAt - a[1].playedAt)
            .slice(0, 120);
          return { history: Object.fromEntries(entries) };
        }),
      clearHistory: () => set({ history: {} }),
      addRecentSearch: (q) =>
        set((s) => ({
          recentSearches: [q, ...s.recentSearches.filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(
            0,
            8,
          ),
        })),
      clearRecentSearches: () => set({ recentSearches: [] }),
    }),
    {
      name: 'pulse-library-v4',
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({
        deviceId: s.deviceId,
        likes: s.likes,
        downloads: s.downloads,
        history: s.history,
        recentSearches: s.recentSearches,
      }),
    },
  ),
);

// ————————————————————————— Player (ephemeral, 100% Full-Track) —————————————————————————

export type RepeatMode = 'off' | 'all' | 'one';
export type VideoViewMode = 'cover' | 'video';

export type DownloadNotice = {
  trackId: string;
  trackTitle: string;
  artist: string;
  ssUrl?: string;
  stage: 'converting' | 'downloading' | 'done' | 'error';
  progress: number;
  loadedBytes?: number;
  totalBytes?: number;
  message?: string;
};

/** Fisher-Yates shuffle producing a permutation of indices with `first` placed at position 0. */
function buildShuffleOrder(length: number, first: number): number[] {
  const order = Array.from({ length }, (_, i) => i);
  for (let i = length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const pos = order.indexOf(first);
  if (pos > 0) {
    [order[0], order[pos]] = [order[pos], order[0]];
  }
  return order;
}

type PlayerState = {
  officialMode: boolean;
  restrictedEmbeds: Record<string, boolean>;
  queue: Track[];
  index: number;
  /** Fisher-Yates permutation of queue indices used while shuffle is ON (prevents repeats!) */
  shuffleOrder: number[];
  shufflePos: number;
  playing: boolean;
  expanded: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  shuffle: boolean;
  repeat: RepeatMode;
  pendingSeek: number | null;
  activeYoutubeId: string | null;
  activeYoutubeCandidates: string[];
  activeYoutubeIndex: number;
  resolvingFull: boolean;
  videoViewMode: VideoViewMode;
  playbackError: string | null;
  streamNonce: number;
  /** Consecutive auto-skips caused by unplayable tracks (resets on successful playback) */
  autoSkipCount: number;
  dlProgress: Record<string, number>;
  dlErrors: Record<string, string>;
  dlNotice: DownloadNotice | null;
  currentTrack: () => Track | undefined;
  playTracks: (
    tracks: Track[],
    startIndex?: number,
    opts?: { shuffle?: boolean; official?: boolean; details?: string },
  ) => void;
  playTrack: (track: Track) => void;
  enqueueNext: (track: Track) => void;
  appendToQueue: (tracks: Track[]) => void;
  togglePlay: () => void;
  next: (opts?: { auto?: boolean; failed?: boolean }) => void;
  prev: () => void;
  seek: (seconds: number) => void;
  clearSeek: () => void;
  setTime: (current: number, duration: number) => void;
  setPlaying: (v: boolean) => void;
  setExpanded: (v: boolean) => void;
  setVolume: (v: number) => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  setActiveYoutubeId: (vid: string | null) => void;
  setYoutubeResolution: (candidates: string[]) => void;
  tryNextYoutubeCandidate: () => string | null;
  setResolvingFull: (v: boolean) => void;
  setVideoViewMode: (mode: VideoViewMode) => void;
  setPlaybackError: (msg: string | null) => void;
  resetAutoSkip: () => void;
  updateTrackInQueue: (id: string, patch: Partial<Track>) => void;
  bumpStreamNonce: () => void;
  stop: () => void;
  setDlProgress: (id: string, v: number) => void;
  clearDlProgress: (id: string) => void;
  setDlError: (id: string, msg: string) => void;
  clearDlError: (id: string) => void;
  setDlNotice: (notice: DownloadNotice | null) => void;
};

export const usePlayer = create<PlayerState>()((set, get) => {
  /** Shared state patch applied whenever the current track changes. */
  const trackChangePatch = (chosen: Track | undefined, requested = get().officialMode) => {
    const officialMode = Boolean(requested && chosen?.youtubeId && chosen.youtubeCandidates?.length);

    return {
      currentTime: 0,
      duration: chosen?.duration ?? 0,
      playing: true,
      pendingSeek: null,
      playbackError: null,
      resolvingFull: true,
      officialMode,
      ...(officialMode ? { expanded: true } : {}),
      videoViewMode: (officialMode ? 'video' : 'cover') as VideoViewMode,
      streamNonce: get().streamNonce + 1,
      activeYoutubeCandidates: officialMode ? chosen!.youtubeCandidates! : [],
      activeYoutubeIndex: 0,
      activeYoutubeId: officialMode ? chosen!.youtubeId! : null,
    };
  };

  return {
    restrictedEmbeds: {},
    officialMode: false,
    queue: [],
    index: -1,
    shuffleOrder: [],
    shufflePos: 0,
    playing: false,
    expanded: false,
    currentTime: 0,
    duration: 0,
    volume: 0.9,
    shuffle: false,
    repeat: 'off',
    pendingSeek: null,
    activeYoutubeId: null,
    activeYoutubeCandidates: [],
    activeYoutubeIndex: 0,
    resolvingFull: false,
    videoViewMode: 'cover',
    playbackError: null,
    streamNonce: 0,
    autoSkipCount: 0,
    dlProgress: {},
    dlErrors: {},
    dlNotice: null,

    currentTrack: () => {
      const { queue, index } = get();
      return index >= 0 ? queue[index] : undefined;
    },

    playTracks: (tracks, startIndex = 0, opts) => {
      if (!tracks.length) return;
      const shuffle = opts?.shuffle ?? get().shuffle;
      let index = Math.min(Math.max(startIndex, 0), tracks.length - 1);
      if (opts?.shuffle) {
        index = Math.floor(Math.random() * tracks.length);
      }
      const shuffleOrder = shuffle ? buildShuffleOrder(tracks.length, index) : [];
      set({
        queue: tracks,
        index,
        shuffle,
        shuffleOrder,
        shufflePos: shuffle ? 0 : 0,
        autoSkipCount: 0,
        ...trackChangePatch(tracks[index], !!opts?.official),
        ...(opts?.details
          ? { expanded: true, playing: false, resolvingFull: false, playbackError: opts.details }
          : {}),
      });
    },

    playTrack: (track) => {
      get().playTracks([track], 0, { shuffle: false });
    },

    enqueueNext: (track) =>
      set((s) => {
        const queue = [...s.queue];
        queue.splice(s.index + 1, 0, track);
        return {
          queue,
          shuffleOrder: s.shuffle ? buildShuffleOrder(queue.length, s.index) : [],
          shufflePos: 0,
        };
      }),

    appendToQueue: (tracks) =>
      set((s) => {
        const existing = new Set(s.queue.map((t) => t.id));
        const fresh = tracks.filter((t) => !existing.has(t.id));
        if (!fresh.length) return {};
        const queue = [...s.queue, ...fresh];
        return {
          queue,
          shuffleOrder: s.shuffle ? buildShuffleOrder(queue.length, s.index) : [],
          shufflePos: 0,
        };
      }),

    togglePlay: () => {
      const { queue, playing } = get();
      if (!queue.length) return;
      set({ playing: !playing, autoSkipCount: 0 });
    },

    next: (opts) => {
      const { queue, index, shuffle, repeat, shuffleOrder, shufflePos, autoSkipCount } = get();
      if (!queue.length) return;

      // Guard: stop endless auto-skipping if many tracks in a row are unplayable
      const nextAutoSkip = opts?.failed ? autoSkipCount + 1 : 0;
      if (opts?.failed && nextAutoSkip >= Math.min(queue.length, 8)) {
        set({
          playing: false,
          autoSkipCount: 0,
          playbackError: 'Не удалось воспроизвести несколько треков подряд — проверь соединение',
        });
        return;
      }

      if (queue.length === 1 && opts?.auto && repeat === 'off') {
        set({ playing: false, currentTime: 0, pendingSeek: 0, resolvingFull: false });
        return;
      }
      if (queue.length === 1) {
        set({ autoSkipCount: nextAutoSkip, ...trackChangePatch(queue[0]), pendingSeek: 0 });
        return;
      }

      let nextIndex: number;

      if (shuffle) {
        // Walk sequentially through the pre-built permutation — every track plays exactly once per cycle
        let order = shuffleOrder;
        let pos = shufflePos;
        if (order.length !== queue.length || !order.includes(index)) {
          order = buildShuffleOrder(queue.length, index);
          pos = 0;
        }
        if (pos + 1 < order.length) {
          pos += 1;
        } else if (repeat === 'all') {
          order = buildShuffleOrder(queue.length, -1);
          pos = 0;
        } else {
          set({ playing: false, currentTime: 0, pendingSeek: 0, resolvingFull: false, autoSkipCount: 0 });
          return;
        }
        nextIndex = order[pos];
        set({
          index: nextIndex,
          shuffleOrder: order,
          shufflePos: pos,
          autoSkipCount: nextAutoSkip,
          ...trackChangePatch(queue[nextIndex]),
        });
        return;
      }

      if (index + 1 < queue.length) {
        nextIndex = index + 1;
      } else if (repeat === 'all') {
        nextIndex = 0;
      } else {
        set({ playing: false, currentTime: 0, pendingSeek: 0, resolvingFull: false, autoSkipCount: 0 });
        return;
      }

      set({
        index: nextIndex,
        autoSkipCount: nextAutoSkip,
        ...trackChangePatch(queue[nextIndex]),
      });
    },

    prev: () => {
      const { queue, index, currentTime, shuffle, shuffleOrder, shufflePos } = get();
      if (!queue.length) return;
      if (currentTime > 4) {
        set({ pendingSeek: 0, currentTime: 0 });
        return;
      }

      if (shuffle && shuffleOrder.length === queue.length && shufflePos > 0) {
        const pos = shufflePos - 1;
        const prevIndex = shuffleOrder[pos];
        set({
          index: prevIndex,
          shufflePos: pos,
          autoSkipCount: 0,
          ...trackChangePatch(queue[prevIndex]),
        });
        return;
      }

      const prevIndex = index > 0 ? index - 1 : queue.length - 1;
      set({
        index: prevIndex,
        autoSkipCount: 0,
        ...trackChangePatch(queue[prevIndex]),
      });
    },

    seek: (seconds) => {
      if (get().currentTrack()?.isLive || !Number.isFinite(seconds)) return;
      const pos = Math.max(0, Math.min(seconds, get().duration || seconds));
      set({ pendingSeek: pos, currentTime: pos });
    },
    clearSeek: () => set({ pendingSeek: null }),
    // Throttled: <audio> fires timeupdate ~4x/sec; re-rendering the whole UI that often caused lag.
    setTime: (current, duration) => {
      const s = get();
      const movedEnough = Math.abs(current - s.currentTime) >= 0.45;
      const durationChanged = duration > 0 && Math.abs(duration - s.duration) >= 0.5;
      const jumped = current < s.currentTime - 0.1;
      if (!movedEnough && !durationChanged && !jumped) return;
      set(durationChanged ? { currentTime: current, duration } : { currentTime: current });
    },
    setPlaying: (v) => set({ playing: v }),
    setExpanded: (v) =>
      set((s) => ({
        expanded: v,
        ...(!v && s.videoViewMode === 'video'
          ? { playing: false, officialMode: false, resolvingFull: false }
          : {}),
        videoViewMode: v ? s.videoViewMode : 'cover',
      })),
    setVolume: (v) => set({ volume: Math.min(1, Math.max(0, v)) }),

    toggleShuffle: () =>
      set((s) => {
        const shuffle = !s.shuffle;
        return {
          shuffle,
          shuffleOrder: shuffle && s.queue.length > 0 ? buildShuffleOrder(s.queue.length, s.index) : [],
          shufflePos: 0,
        };
      }),

    cycleRepeat: () =>
      set((s) => ({ repeat: s.repeat === 'off' ? 'all' : s.repeat === 'all' ? 'one' : 'off' })),

    setActiveYoutubeId: (vid) =>
      set({
        activeYoutubeId: vid,
        activeYoutubeCandidates: vid ? [vid] : [],
        activeYoutubeIndex: 0,
      }),

    setYoutubeResolution: (candidates) =>
      set({
        activeYoutubeCandidates: candidates,
        activeYoutubeIndex: 0,
        activeYoutubeId: candidates[0] ?? null,
      }),

    tryNextYoutubeCandidate: () => {
      const { activeYoutubeCandidates, activeYoutubeIndex } = get();
      const nextIdx = activeYoutubeIndex + 1;
      if (nextIdx < activeYoutubeCandidates.length) {
        const nextVid = activeYoutubeCandidates[nextIdx];
        set({ activeYoutubeIndex: nextIdx, activeYoutubeId: nextVid });
        return nextVid;
      }
      set({ activeYoutubeId: null });
      return null;
    },

    setResolvingFull: (v) => set({ resolvingFull: v }),
    setVideoViewMode: (mode) =>
      set({ videoViewMode: mode, ...(mode === 'cover' ? { officialMode: false } : {}) }),
    setPlaybackError: (msg) => set({ playbackError: msg }),
    resetAutoSkip: () => set({ autoSkipCount: 0 }),
    updateTrackInQueue: (id, patch) =>
      set((s) => ({
        queue: s.queue.map((t) => (t.id === id ? { ...t, ...patch } : t)),
      })),
    bumpStreamNonce: () =>
      set((s) => ({
        streamNonce: s.streamNonce + 1,
        playbackError: null,
        resolvingFull: s.playing,
        videoViewMode: 'cover',
      })),

    stop: () =>
      set({
        officialMode: false,
        videoViewMode: 'cover',
        resolvingFull: false,
        queue: [],
        index: -1,
        shuffleOrder: [],
        shufflePos: 0,
        playing: false,
        currentTime: 0,
        duration: 0,
        expanded: false,
        activeYoutubeId: null,
        activeYoutubeCandidates: [],
        activeYoutubeIndex: 0,
        playbackError: null,
        autoSkipCount: 0,
      }),

    setDlProgress: (id, v) => set((s) => ({ dlProgress: { ...s.dlProgress, [id]: v } })),
    clearDlProgress: (id) =>
      set((s) => {
        const dlProgress = { ...s.dlProgress };
        delete dlProgress[id];
        return { dlProgress };
      }),
    setDlError: (id, msg) => set((s) => ({ dlErrors: { ...s.dlErrors, [id]: msg } })),
    clearDlError: (id) =>
      set((s) => {
        const dlErrors = { ...s.dlErrors };
        delete dlErrors[id];
        return { dlErrors };
      }),
    setDlNotice: (notice) => set({ dlNotice: notice }),
  };
});

export function getCurrentTrack(): Track | undefined {
  return usePlayer.getState().currentTrack();
}

/** Toggles like for the currently playing track (used by lock-screen notification actions). */
export function toggleLikeCurrentTrack(): { liked: boolean; track: Track } | null {
  const track = usePlayer.getState().currentTrack();
  if (!track) return null;
  const liked = useLibrary.getState().toggleLike(track);
  return { liked, track };
}
