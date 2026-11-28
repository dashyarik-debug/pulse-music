/**
 * Shared client + server helpers for automatic `ss` YouTube URL transformation
 * (`youtube.com/watch?v=...` -> `ssyoutube.com/watch?v=...`) and metadata cleanup.
 */

export function extractYoutubeVideoId(input?: string | null): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) return trimmed;

  const patterns = [
    /(?:ss)?youtu\.be\/([A-Za-z0-9_-]{11})/i,
    /(?:ss)?youtube\.com\/(?:watch\?.*v=|embed\/|shorts\/|live\/|v\/)([A-Za-z0-9_-]{11})/i,
    /[?&]v=([A-Za-z0-9_-]{11})/i,
  ];

  for (const re of patterns) {
    const m = trimmed.match(re);
    if (m?.[1]) return m[1];
  }
  return null;
}

export function isYoutubeOrSsUrl(input?: string | null): boolean {
  if (!input) return false;
  const s = input.trim();
  return /(?:^https?:\/\/)?(?:www\.|m\.|music\.)?(?:ss)?(?:youtube\.com|youtu\.be)\//i.test(s) && Boolean(extractYoutubeVideoId(s));
}

/**
 * Automatically prepends `ss` before `youtube.com` for any YouTube link or video ID:
 * e.g. `https://www.youtube.com/watch?v=fHI8X4OXluQ` -> `https://www.ssyoutube.com/watch?v=fHI8X4OXluQ`
 *      `https://youtu.be/fHI8X4OXluQ`                -> `https://www.ssyoutube.com/watch?v=fHI8X4OXluQ`
 */
export function toSsYoutubeUrl(urlOrVideoId?: string | null): string | null {
  const vid = extractYoutubeVideoId(urlOrVideoId);
  if (!vid) return null;
  return `https://www.ssyoutube.com/watch?v=${vid}`;
}

export function parseYoutubeTrackMeta(
  rawTitle?: string | null,
  rawAuthor?: string | null
): { artist: string; title: string } {
  const cleanChannel = (rawAuthor ?? '')
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/VEVO$/i, '')
    .trim();

  const cleanedTitle = (rawTitle ?? '')
    .replace(
      /\s*[\(\[](?:official\s+(?:music\s+)?video|official\s+audio|official\s+lyric\s+video|lyric\s+video|lyrics|audio|hd|hq|4k|клип|официальный\s+клип|официальное\s+аудио|премьера[^)\]]*)[\)\]]/gi,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim();

  const parts = cleanedTitle.split(/\s+[-–—]\s+/);
  if (parts.length >= 2) {
    const artist = parts[0].trim() || cleanChannel || 'YouTube Audio';
    const title = parts.slice(1).join(' — ').trim() || cleanedTitle;
    return { artist, title };
  }

  return {
    artist: cleanChannel || 'YouTube Audio',
    title: cleanedTitle || 'Аудиотрек',
  };
}
