import type { Track } from './types';
// Only public, licensed files. No tokens or user-controlled redirect destinations.
// The catalog ID is required. An ISRC, when supplied, must agree on both sides.
export function masterFor(song: Pick<Track, 'id' | 'duration' | 'isrc'>, raw?: string) {
  if (!raw || !/^(?:it|dz)_\d+$/.test(song.id) || !Number.isFinite(song.duration) || song.duration <= 35)
    return null;
  try {
    const row = JSON.parse(raw)?.[song.id];
    if (
      !row ||
      row.studio !== true ||
      !Number.isFinite(row.duration) ||
      row.duration <= 35 ||
      Math.abs(song.duration - row.duration) > 2
    )
      return null;
    if (
      row.isrc &&
      (!/^[a-z]{2}[a-z0-9]{3}\d{7}$/i.test(row.isrc) || row.isrc.toUpperCase() !== song.isrc?.toUpperCase())
    )
      return null;
    const valid = (src: unknown) => {
      if (typeof src !== 'string') return;
      const url = new URL(src);
      if (
        url.protocol === 'https:' &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash &&
        /\.(?:mp3|m4a|aac|ogg|opus|wav|flac)$/i.test(url.pathname)
      )
        return url.href;
    };
    const primary = valid(row.url);
    if (!primary) return null;
    const backup = valid(row.backup);
    return {
      primary,
      ...(row.cache === true ? { cache: true } : {}),
      backup: backup !== primary ? backup : undefined,
      downloadable: row.downloadable === true,
    };
  } catch {
    return null;
  }
}
