import 'server-only';
import type { Track } from './types';

const RB_HOSTS = [
  'https://de1.api.radio-browser.info',
  'https://fi1.api.radio-browser.info',
  'https://at1.api.radio-browser.info',
];

type RadioStationRaw = {
  stationuuid: string;
  name?: string;
  url_resolved?: string;
  url?: string;
  favicon?: string;
  tags?: string;
  country?: string;
  bitrate?: number;
};

/** Verified live stations that work reliably through our HTTPS proxy for 24/7 non-stop original hits. */
export const CURATED_RADIO_TRACKS: Track[] = [
  {
    id: 'rd_europaplus',
    title: 'Европа Плюс — Главные хиты 24/7',
    artist: 'Прямой эфир · Поп-хиты',
    duration: 0,
    genre: 'Pop Hits',
    source: 'radio',
    isFullAudio: true,
    isLive: true,
    radioStreamUrl: 'http://ep256.hostingradio.ru:8052/europaplus256.mp3',
  },
  {
    id: 'rd_rockfm',
    title: 'ROCK FM — Легенды мирового рока',
    artist: 'Прямой эфир · Рок 24/7',
    duration: 0,
    genre: 'Rock',
    source: 'radio',
    isFullAudio: true,
    isLive: true,
    radioStreamUrl: 'http://nashe1.hostingradio.ru/rock-128.mp3',
  },
  {
    id: 'rd_retrofm',
    title: 'Ретро FM — Золотые оригиналы 80-х и 90-х',
    artist: 'Прямой эфир · Хиты эпохи',
    duration: 0,
    genre: 'Retro',
    source: 'radio',
    isFullAudio: true,
    isLive: true,
    radioStreamUrl: 'http://retroserver.streamr.ru:8043/retro256.mp3',
  },
  {
    id: 'rd_rusradio',
    title: 'Русское Радио — Русские хиты',
    artist: 'Прямой эфир · На русском',
    duration: 0,
    genre: 'Russian Pop',
    source: 'radio',
    isFullAudio: true,
    isLive: true,
    radioStreamUrl: 'https://rusradio.hostingradio.ru/rusradio96.aacp',
  },
  {
    id: 'rd_relaxfm',
    title: 'Relax FM — Chillout & Lounge',
    artist: 'Прямой эфир · Без суеты',
    duration: 0,
    genre: 'Chillout',
    source: 'radio',
    isFullAudio: true,
    isLive: true,
    radioStreamUrl: 'https://pub0201.101.ru/stream/trust/mp3/128/24?',
  },
  {
    id: 'rd_spokoynoe',
    title: 'Спокойное Радио — 320 kbps HD',
    artist: 'Прямой эфир · HD звук',
    duration: 0,
    genre: 'Ambient',
    source: 'radio',
    isFullAudio: true,
    isLive: true,
    radioStreamUrl: 'https://listen9.myradio24.com/6262',
  },
];

function mapStationToTrack(s: RadioStationRaw): Track | null {
  const streamUrl = (s.url_resolved || s.url || '').trim();
  if (!streamUrl || !/^https?:\/\//i.test(streamUrl)) return null;
  const tagLabel = (s.tags || '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 2)
    .join(' · ');
  const br = s.bitrate && s.bitrate > 0 ? `${s.bitrate} kbps` : 'Прямой эфир';
  return {
    id: `rd_${s.stationuuid}`,
    title: (s.name || 'Радиостанция').trim(),
    artist: [s.country, tagLabel || br].filter(Boolean).join(' · ') || 'Радио 24/7',
    artwork: s.favicon && /^https?:\/\//i.test(s.favicon) ? s.favicon : undefined,
    artworkLarge: s.favicon && /^https?:\/\//i.test(s.favicon) ? s.favicon : undefined,
    duration: 0,
    genre: tagLabel || 'Radio',
    source: 'radio',
    isFullAudio: true,
    isLive: true,
    radioStreamUrl: streamUrl,
  };
}

export async function searchRadioStations(opts: { query?: string; tag?: string; countrycode?: string; limit?: number }): Promise<Track[]> {
  const params = new URLSearchParams({
    order: 'clickcount',
    reverse: 'true',
    hidebroken: 'true',
    limit: String(opts.limit ?? 24),
  });
  if (opts.query) params.set('name', opts.query);
  if (opts.tag) params.set('tag', opts.tag);
  if (opts.countrycode) params.set('countrycode', opts.countrycode);

  for (const host of RB_HOSTS) {
    try {
      const res = await fetch(`${host}/json/stations/search?${params.toString()}`, {
        headers: { 'User-Agent': 'PulseMusicApp/2.0', Accept: 'application/json' },
        next: { revalidate: 600 },
        signal: AbortSignal.timeout(7000),
      });
      if (!res.ok) continue;
      const list = (await res.json()) as RadioStationRaw[];
      return list.map(mapStationToTrack).filter((t): t is Track => t !== null);
    } catch {
      continue;
    }
  }
  return [];
}

export async function resolveRadioStreamById(id: string): Promise<string | null> {
  const curated = CURATED_RADIO_TRACKS.find((c) => c.id === id);
  if (curated?.radioStreamUrl) return curated.radioStreamUrl;

  const uuid = id.replace(/^rd_/, '');
  if (!/^[a-z0-9-]{8,64}$/i.test(uuid)) return null;

  for (const host of RB_HOSTS) {
    try {
      const res = await fetch(`${host}/json/stations/byuuid/${encodeURIComponent(uuid)}`, {
        headers: { 'User-Agent': 'PulseMusicApp/2.0', Accept: 'application/json' },
        next: { revalidate: 1800 },
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) continue;
      const list = (await res.json()) as RadioStationRaw[];
      const url = list[0]?.url_resolved || list[0]?.url;
      if (url && /^https?:\/\//i.test(url)) return url;
    } catch {
      continue;
    }
  }
  return null;
}
