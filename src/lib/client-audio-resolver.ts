'use client';

/**
 * Client-side full-audio resolution via public Piped / Invidious / Audius APIs.
 * Runs in the user's browser so requests originate from the user's IP — not
 * blocked like Vercel datacenter IPs.
 *
 * Strategy:
 * 1. Piped / Invidious: search "${artist} - ${title} official audio",
 *    check duration ±3s, reject covers / remixes / slowed / live.
 * 2. Audius: parallel search /v1/tracks/search via Promise.any.
 * 3. Return the first working direct audio stream URL.
 */

const PIPED_INSTANCES = [
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.adminforge.de',
  'https://pipedapi.private.coffee',
  'https://api.piped.private.coffee',
  'https://pipedapi.reallyaweso.me',
];

const INVIDIOUS_INSTANCES = [
  'https://invidious.snopyta.org',
  'https://yewtu.be',
  'https://invidious.nerdvpn.de',
  'https://inv.nadeko.net',
  'https://invidious.f5.si',
];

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
  source: 'piped' | 'invidious' | 'audius';
  videoId?: string;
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

async function tryInvidiousSearch(
  base: string,
  query: string,
  expectedDuration?: number,
  expectedArtist?: string
): Promise<ClientAudioResult | null> {
  try {
    const res = await fetch(`${base}/api/v1/search?q=${encodeURIComponent(query)}&type=video`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    const data = await res.json() as Array<{
      videoId?: string;
      title?: string;
      author?: string;
      lengthSeconds?: number;
      thumbnails?: Array<{ url?: string }>;
    }>;

    for (const item of data.slice(0, 6)) {
      if (!item.videoId) continue;
      const dur = Math.round(item.lengthSeconds ?? 0);
      if (expectedDuration && expectedDuration > 45 && dur > 0 && Math.abs(dur - expectedDuration) > 3)
        continue;

      if (isAltVersion(item.title ?? '', item.author ?? '')) continue;

      if (expectedArtist && item.author) {
        const artistNorm = normArtist(expectedArtist);
        const authorNorm = cleanMatchText(item.author);
        if (
          artistNorm.length >= 3 &&
          !authorNorm.includes(artistNorm) &&
          !authorNorm.includes('topic') &&
          !authorNorm.includes('official') &&
          !authorNorm.includes('music')
        )
          continue;
      }

      try {
        const infoRes = await fetch(`${base}/api/v1/videos/${encodeURIComponent(item.videoId)}`, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(8000),
        });
        if (!infoRes.ok) continue;
        const infoData = await infoRes.json() as {
          adaptiveFormats?: Array<{ mimeType?: string; url?: string; audioOnly?: boolean }>;
          formatStreams?: Array<{ mimeType?: string; url?: string; audioOnly?: boolean }>;
        };
        const allFormats = [...(infoData.adaptiveFormats ?? []), ...(infoData.formatStreams ?? [])];
        const audioStream =
          allFormats.find((f) => f.audioOnly !== false && f.url && /audio/i.test(f.mimeType ?? '')) ??
          allFormats.find((f) => f.url && /^audio\//i.test(f.mimeType ?? ''));
        if (!audioStream?.url) continue;

        return {
          audioUrl: audioStream.url,
          duration: dur,
          title: item.title ?? '',
          artist: item.author ?? expectedArtist ?? '',
          source: 'invidious',
          videoId: item.videoId,
        };
      } catch {
        continue;
      }
    }
    return null;
  } catch {
    return null;
  }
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
      if (expectedDuration && expectedDuration > 45 && dur > 0 && Math.abs(dur - expectedDuration) > 12)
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
  const { artist, title, duration = 0, timeoutMs = 3000 } = params;
  const query = `"${artist} - ${title} official audio"`;

  const promises: Promise<ClientAudioResult | null>[] = [];

  for (const base of PIPED_INSTANCES) {
    promises.push(tryPipedSearch(base, query, duration, artist));
  }
  for (const base of INVIDIOUS_INSTANCES) {
    promises.push(tryInvidiousSearch(base, query, duration, artist));
  }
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

async function tryPipedSearch(
  base: string,
  query: string,
  expectedDuration?: number,
  expectedArtist?: string
): Promise<ClientAudioResult | null> {
  try {
    const res = await fetch(`${base}/api/v1/search?q=${encodeURIComponent(query)}&filter=videos`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    const data = await res.json() as {
      items?: Array<{
        videoId?: string;
        title?: string;
        uploaderName?: string;
        durationSeconds?: number;
        thumbnail?: string;
      }>;
    };

    const items = data.items ?? [];
    for (const item of items.slice(0, 6)) {
      if (!item.videoId) continue;
      const dur = Math.round(item.durationSeconds ?? 0);
      if (expectedDuration && expectedDuration > 45 && dur > 0 && Math.abs(dur - expectedDuration) > 3)
        continue;

      if (isAltVersion(item.title ?? '', item.uploaderName ?? '')) continue;

      if (expectedArtist && item.uploaderName) {
        const artistNorm = normArtist(expectedArtist);
        const uploaderNorm = cleanMatchText(item.uploaderName);
        if (
          artistNorm.length >= 3 &&
          !uploaderNorm.includes(artistNorm) &&
          !uploaderNorm.includes('topic') &&
          !uploaderNorm.includes('official') &&
          !uploaderNorm.includes('music')
        )
          continue;
      }

      try {
        const streamRes = await fetch(
          `${base}/api/v1/streams/${encodeURIComponent(item.videoId)}`,
          { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000) }
        );
        if (!streamRes.ok) continue;
        const streamData = await streamRes.json() as {
          streams?: Array<{ type?: string; mimeType?: string; url?: string }>;
        };
        const audioStream =
          streamData.streams?.find((s) => s.type === 'audio' && s.url && s.mimeType?.includes('audio/mp4')) ??
          streamData.streams?.find((s) => s.type === 'audio' && s.url);
        if (!audioStream?.url) continue;

        return {
          audioUrl: audioStream.url,
          duration: dur,
          title: item.title ?? '',
          artist: item.uploaderName ?? expectedArtist ?? '',
          source: 'piped',
          videoId: item.videoId,
        };
      } catch {
        continue;
      }
    }
    return null;
  } catch {
    return null;
  }
}