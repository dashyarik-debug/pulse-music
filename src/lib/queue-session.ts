import type { Track } from './types';
import type { RepeatMode } from '../store/app';

export const SESSION_KEY = 'pulse-queue-v1';
type Session = {
  queue: Track[];
  index: number;
  currentTime: number;
  volume: number;
  shuffle: boolean;
  shuffleOrder: number[];
  repeat: RepeatMode;
};
const limit = 250;
const clamp = (n: number, max: number) => (Number.isFinite(n) ? Math.min(max, Math.max(0, n)) : 0);
function cover(url?: string) {
  return typeof url === 'string' && /^https:\/\/[^@?#]+$/.test(url) && url.length < 1024 ? url : undefined;
}
function clean(t: Track): Track {
  if (
    !t ||
    !/^[\w-]{1,96}$/.test(t.id) ||
    typeof t.title !== 'string' ||
    typeof t.artist !== 'string' ||
    !Number.isFinite(t.duration)
  )
    throw new Error('Invalid song');
  return {
    id: t.id,
    title: t.title.slice(0, 300),
    artist: t.artist.slice(0, 200),
    album: t.album?.slice(0, 300),
    duration: clamp(t.duration, 86400),
    source: t.source,
    isrc: t.isrc,
    audioId: t.audioId,
    isLive: t.isLive,
    licensed: t.licensed,
    isFullAudio: t.isFullAudio,
    downloadable: t.downloadable,
    explicit: t.explicit,
    artistId: t.artistId,
    albumId: t.albumId,
    artwork: cover(t.artwork),
    artworkLarge: cover(t.artworkLarge),
  };
}
// Do not serialize stream URLs, playback intent or video mode. Resolve again on first Play.
export function encodeSession(s: Session) {
  const offset = Math.max(0, Math.min(s.index - 50, s.queue.length - limit));
  const queue = s.queue.slice(offset, offset + limit).map(clean);
  const shuffleOrder = s.shuffle
    ? s.shuffleOrder.filter((i) => i >= offset && i < offset + queue.length).map((i) => i - offset)
    : [];
  return JSON.stringify({
    queue,
    index: s.index - offset,
    currentTime: s.currentTime,
    volume: s.volume,
    shuffle: s.shuffle,
    shuffleOrder,
    repeat: s.repeat,
  });
}
export function decodeSession(raw: string | null) {
  if (!raw || raw.length > 1500000) return null;
  try {
    const s = JSON.parse(raw) as Session;
    if (!Array.isArray(s.queue) || s.queue.length > limit || !Number.isInteger(s.index) || !s.queue[s.index])
      return null;
    const queue = s.queue.map(clean);
    const song = queue[s.index];
    const order = s.shuffleOrder;
    const shuffle =
      s.shuffle === true &&
      Array.isArray(order) &&
      order.length === queue.length &&
      new Set(order).size === queue.length &&
      order.every((i) => Number.isInteger(i) && i >= 0 && i < queue.length);
    const repeat: RepeatMode = s.repeat === 'all' || s.repeat === 'one' ? s.repeat : 'off';
    return {
      queue,
      index: s.index,
      duration: song.duration,
      playing: false,
      resolvingFull: false,
      currentTime:
        song.isLive || s.currentTime >= song.duration - 0.5 ? 0 : clamp(s.currentTime, song.duration),
      volume: Number.isFinite(s.volume) ? clamp(s.volume, 1) : 0.9,
      repeat,
      shuffle,
      shuffleOrder: shuffle ? order : [],
      shufflePos: shuffle ? order.indexOf(s.index) : 0,
    };
  } catch {
    return null;
  }
}
