'use client';

/**
 * Client-side full-audio resolution via publicly CORS-compatible Audius API nodes.
 * Runs in the user's browser so requests originate from the user's IP — not
 * blocked like Vercel datacenter IPs.
 *
 * Strategy:
 * 1. Audius: parallel search /v1/tracks/search across public hosts via Promise.any,
 *    check duration ±5s, reject covers / remixes / slowed / live.
 * 2. Return the first working direct audio stream URL, or null on timeout.
 */

const AUDIUS_HOSTS = [
  'https://api.audius.co',
  'https://discoveryprovider.audius.co',
  'https://discoveryprovider2.audius.co',
  'https://discoveryprovider3.audius.co',
];

export type ClientAudioResult = {
  audioUrl: string;
  duration: number;
  title: string;
  artist: string;
  source: 'audius';
};

function cleanMatchText(s: string): string {
  return s
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normArtist(artist: string): string {
  return cleanMatchText(artist.split(/,|&|\bfeat\.?\b/i)[0] ?? artist);
}

const ALT_BAD = /\b(?:slowed|sped\s*up|speed\s*up|nightcore|8d|16d|bass\s*boosted|karaoke|караоке|instrumental|минусовка|cover|кавер|перепев\w*|ремикс|remix|rework|remake|flip|bootleg|mashup|edit|редакция|live|концерт\w*|лайв|вживую|acoustic|акустик\w*|unplugged|demo|concert|festival|tour|acapella|a cappella)\b/i;

function isAltVersion(title: string, channel: string): boolean {
  return ALT_BAD.test(`${title} ${channel}`);
}


async function tryAudiusSearch(
  host: string,
  query: string,
  expectedDuration?: number,
  expectedArtist?: string
): Promise<ClientAudioResult | null> {
  try {
    const res = await fetch(`${host}/v1/tracks/search?query=${encodeURIComponent(query)}&limit=10`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    const data = await res.json() as {
      data?: Array<{
        id?: string;
        title?: string;
        user?: { name?: string };
        duration?: number;
        play_count?: number;
      }>;
    };

    for (const track of data.data ?? []) {
      if (!track.id) continue;
      const dur = Math.round(track.duration ?? 0);
      if (expectedDuration && expectedDuration > 45 && dur > 0 && Math.abs(dur - expectedDuration) > 5)
        continue;

      if (isAltVersion(track.title ?? '', track.user?.name ?? '')) continue;

      if (expectedArtist && track.user?.name) {
        const artistNorm = normArtist(expectedArtist);
        const uploaderNorm = cleanMatchText(track.user.name);
        if (
          artistNorm.length >= 3 &&
          !uploaderNorm.includes(artistNorm) &&
          !uploaderNorm.includes('topic') &&
          !uploaderNorm.includes('official') &&
          !uploaderNorm.includes('music')
        )
          continue;
      }

      return {
        audioUrl: `${host}/v1/tracks/${encodeURIComponent(track.id)}/stream`,
        duration: dur,
        title: track.title ?? '',
        artist: track.user?.name ?? expectedArtist ?? '',
        source: 'audius',
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function resolveAudioClientSide(params: {
  artist: string;
  title: string;
  duration?: number;
  timeoutMs?: number;
}): Promise<ClientAudioResult | null> {
  const { artist, title, duration = 0, timeoutMs = 6000 } = params;
  const query = `"${artist} - ${title} official audio"`;

  const promises: Promise<ClientAudioResult | null>[] = [];
  for (const host of AUDIUS_HOSTS) {
    promises.push(tryAudiusSearch(host, query, duration, artist));
  }

  const timeoutPromise = new Promise<ClientAudioResult | null>((resolve) => {
    setTimeout(() => resolve(null), timeoutMs);
  });

  try {
    const first = await Promise.any([...promises, timeoutPromise]);
    return first;
  } catch {
    return null;
  }
}