import 'server-only';
import type { Track } from './types';

/**
 * Open independent music catalog powered by the public Audius discovery API.
 * All tracks here are independent releases that are free & full-length MP3 streams.
 */

const HOSTS = [
  'https://api.audius.co',
  'https://discoveryprovider.audius.co',
  'https://discoveryprovider2.audius.co',
  'https://discoveryprovider3.audius.co',
];

type AudiusUser = { name?: string };
type AudiusTrack = {
  id: string;
  title?: string;
  genre?: string;
  mood?: string;
  duration?: number;
  play_count?: number;
  artwork?: { '150x150'?: string; '480x480'?: string; '1000x1000'?: string };
  user?: AudiusUser;
};

export function mapAudiusTrack(t: AudiusTrack): Track {
  const rawId = t.id.startsWith('au_') ? t.id.slice(3) : t.id;
  return {
    id: `au_${rawId}`,
    title: t.title ?? 'Без названия',
    artist: t.user?.name ?? 'Неизвестный исполнитель',
    artwork: t.artwork?.['480x480'] ?? t.artwork?.['150x150'],
    artworkLarge: t.artwork?.['1000x1000'] ?? t.artwork?.['480x480'],
    duration: Math.round(t.duration ?? 0),
    genre: t.genre,
    mood: t.mood,
    playCount: t.play_count,
    source: 'audius',
    isFullAudio: true,
  };
}

async function fetchJson<T>(path: string, revalidate = 300): Promise<T> {
  let lastError: unknown = null;
  for (const host of HOSTS) {
    try {
      const res = await fetch(`${host}${path}`, {
        next: { revalidate },
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) {
        lastError = new Error(`Audius ${res.status} @ ${host}`);
        continue;
      }
      const json = (await res.json()) as { data: T };
      return json.data;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Audius временно недоступен');
}

export async function trendingAudiusTracks(opts?: { genre?: string; time?: string; limit?: number }): Promise<Track[]> {
  const params = new URLSearchParams();
  params.set('limit', String(opts?.limit ?? 20));
  const time = opts?.time;
  if (time && ['day', 'week', 'month', 'year', 'allTime'].includes(time)) params.set('time', time);
  if (opts?.genre) params.set('genre', opts.genre);
  const data = await fetchJson<AudiusTrack[]>(`/v1/tracks/trending?${params.toString()}`, 600);
  return (Array.isArray(data) ? data : []).map(mapAudiusTrack);
}

export async function searchAudiusTracks(query: string, limit = 20): Promise<Track[]> {
  const params = new URLSearchParams({ query, limit: String(limit) });
  const data = await fetchJson<AudiusTrack[]>(`/v1/tracks/search?${params.toString()}`, 120);
  return (Array.isArray(data) ? data : []).map(mapAudiusTrack);
}

export { HOSTS as AUDIUS_HOSTS };
