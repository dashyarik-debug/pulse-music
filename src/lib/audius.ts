import 'server-only';
import type { Track } from './types';
import { canDownload, openStream, type Permissions } from './access';
import { fitsDuration, isAlternate, sameRecording, stripEditionSuffix } from './studio';

type Entry = Permissions & {
  id: string;
  title: string;
  duration: number;
  genre?: string;
  mood?: string;
  play_count?: number;
  artwork?: { '150x150'?: string; '480x480'?: string; '1000x1000'?: string };
  user?: { name?: string };
  isrc?: string;
  stream?: { url?: string };
};
const valid = (t: Entry) =>
  !!t &&
  /^[a-zA-Z0-9]{2,20}$/.test(t.id) &&
  openStream(t) &&
  !!t.title &&
  !!t.user?.name &&
  !isAlternate(t.title, t.user.name) &&
  !/\b(?:mix|dj set|mash[ -]?up|bootleg|flip|rework)\b/i.test(t.title) &&
  fitsDuration(t.duration, 0) &&
  t.duration <= 1800;
function mapTrack(t: Entry): Track {
  return {
    id: 'au_' + t.id,
    title: t.title,
    artist: t.user!.name!,
    artwork: t.artwork?.['480x480'] ?? t.artwork?.['150x150'],
    artworkLarge: t.artwork?.['1000x1000'] ?? t.artwork?.['480x480'],
    duration: Math.round(t.duration),
    genre: t.genre,
    mood: t.mood,
    playCount: t.play_count,
    source: 'audius',
    isFullAudio: true,
    isrc: t.isrc,
    downloadable: canDownload(t),
  };
}
// Coalesce identical searches. Never persist signed playback links in the Next.js data cache.
const recent = new Map<string, { until: number; pending: Promise<unknown> }>();
function request<T>(path: string, seconds: number): Promise<T> {
  const previous = recent.get(path);
  if (previous && previous.until > Date.now()) return previous.pending as Promise<T>;
  if (recent.size >= 64) recent.delete(recent.keys().next().value!);
  const pending = fetch('https://api.audius.co/v1/tracks/' + path, {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(path.startsWith('trending') ? 5200 : 3000),
  })
    .then(async (response) => {
      if (!response.ok) throw new Error('Audius unavailable');
      return ((await response.json()) as { data: T }).data;
    })
    .catch((e) => {
      if (recent.get(path)?.pending === pending) recent.delete(path);
      throw e;
    });
  recent.set(path, { until: Date.now() + seconds * 1000, pending });
  return pending;
}
export async function getOpenTrack(id: string) {
  if (!/^[A-Za-z0-9]{2,20}$/.test(id)) return null;
  const track = await request<Entry>(id, 60).catch(() => null);
  return track && track.id === id && valid(track) ? mapTrack(track) : null;
}
export async function searchAudiusTracks(q: string, limit = 20) {
  const items = await request<Entry[]>(
    'search?' + new URLSearchParams({ query: q, limit: String(limit) }),
    120,
  );
  return items.filter(valid).map(mapTrack);
}
export async function openRotation(artist = '', id = '') {
  // A single lookup prepares an album without blocking its initial render.
  const path =
    id || (artist ? 'search?' + new URLSearchParams({ query: artist, limit: '80' }) : 'trending?limit=40');
  const items = id ? [await request<Entry>(id, 45)] : await request<Entry[]>(path, 45);
  const tracks = items.filter((t) => valid(t) && (!id || t.id === id)).slice(0, artist ? 80 : 32);
  const streams: Record<string, string> = {};
  for (const t of tracks) {
    // Short-lived playback URLs must never enter the library, SQL or a service-worker cache.
    const url = t.stream?.url;
    if (url && /^https:\/\/[a-z\d.-]+\/tracks\/cidstream\//i.test(url)) streams['au_' + t.id] = url;
  }
  return { tracks: tracks.map(mapTrack), streams };
}
export function matchOpenTrack(song: Pick<Track, 'title' | 'artist' | 'duration' | 'isrc'>, items: Track[]) {
  return items.find((t) => t.source === 'audius' && sameRecording(song, t));
}
export async function findOpenTrack(song: Pick<Track, 'title' | 'artist' | 'duration' | 'isrc'>) {
  const title = stripEditionSuffix(song.title);
  // Search indexes may omit the uploader's name. Neither query relaxes the match.
  const queries = [song.artist + ' ' + title, title];
  let failed = false;
  try {
    return await Promise.any(
      queries.map(async (query) => {
        const tracks = await searchAudiusTracks(query).catch(() => {
          failed = true;
          return [];
        });
        const match = matchOpenTrack(song, tracks);
        if (!match) throw new Error('No matching recording');
        return match;
      }),
    );
  } catch {
    return failed ? null : undefined;
  }
}
