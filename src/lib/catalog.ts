import 'server-only';
import { desc, eq, ilike, or } from 'drizzle-orm';
import { db } from '@/db';
import { trackResolutions, uploadedTracks } from '@/db/schema';
import { FEATURED_ARTIST_IDS } from './genres';
import { AUDIUS_HOSTS, searchAudiusTracks } from './audius';
import { extractYoutubeVideoId } from './ss-youtube';
import { detectVersion, requestedAlternate } from './version-label';

/** Basic Cyrillic ↔ Latin transliteration for artist name matching (Кино→kino, Баста→basta). */
function transliterate(s: string): string {
  const map: Record<string, string> = {
    а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ё:'yo',ж:'zh',з:'z',и:'i',й:'y',к:'k',л:'l',м:'m',
    н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',х:'kh',ц:'ts',ч:'ch',ш:'sh',щ:'shch',
    ъ:'',ы:'y',ь:'',э:'e',ю:'yu',я:'ya',
  };
  return s.split('').map((c) => map[c] ?? c).join('');
}
import type { AlbumDetail, AlbumSummary, ArtistDetail, ArtistSummary, Track } from './types';

// ———————————————————————— Anti-Cover & Original-Studio-First Engine ————————————————————————

const COVER_PATTERNS = [
  /\bcover\b/i,
  /\bcovers\b/i,
  /кавер/i,
  /\btribute\b/i,
  /трибьют/i,
  /\bkaraoke\b/i,
  /караоке/i,
  /\b8[- ]?bit\b/i,
  /\blullaby\b/i,
  /originally performed by/i,
  /made famous by/i,
  /in the style of/i,
  /\bmashup\b/i,
  /мэшап/i,
  /\bbootleg\b/i,
  /\bnightcore\b/i,
];

const REMIX_OR_ALT_PATTERNS = [
  /\bremix\b/i,
  /ремикс/i,
  /\bsped up\b/i,
  /\bslowed\b/i,
  /\blive at\b/i,
  /\b\(live\)\b/i,
  /\binstrumental\b/i,
  /минусовка/i,
];

export function queryWantsCoversOrAlts(query: string): { wantsCover: boolean; wantsAlt: boolean } {
  const q = query.toLowerCase();
  const wantsCover = /cover|кавер|tribute|трибьют|karaoke|караоке|mashup|мэшап/.test(q);
  const wantsAlt = /remix|ремикс|slowed|sped up|live|instrumental|минус/.test(q);
  return { wantsCover, wantsAlt };
}

export function isCoverOrBootleg(track: Pick<Track, 'title' | 'artist' | 'album'>): boolean {
  const hay = `${track.title} || ${track.artist} || ${track.album ?? ''}`;
  return COVER_PATTERNS.some((re) => re.test(hay));
}

function isRemixOrAlt(track: Pick<Track, 'title' | 'album'>): boolean {
  const hay = `${track.title} || ${track.album ?? ''}`;
  return REMIX_OR_ALT_PATTERNS.some((re) => re.test(hay));
}

function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function filterAndRankOriginals(
  tracks: Track[],
  opts: { query?: string; originalsOnly?: boolean } = {}
): Track[] {
  const query = opts.query ?? '';
  const originalsOnly = opts.originalsOnly ?? true;
  const { wantsCover, wantsAlt } = queryWantsCoversOrAlts(query);

  const filtered = tracks.filter((t) => {
    // Reject truncated <45s entries so catalog never lists 30s snippets as songs
    if (!t.isLive && t.duration > 0 && t.duration < 45) return false;
    if (originalsOnly && !wantsCover && isCoverOrBootleg(t)) return false;
    return true;
  });

  if (!query.trim()) return dedupeTracks(filtered);

  const qNorm = norm(query);
  const qTokens = qNorm.split(' ').filter((w) => w.length > 1);

  const scored = filtered.map((t, idx) => {
    let score = 0;
    const tNorm = norm(t.title);
    const aNorm = norm(t.artist);
    const full = `${aNorm} ${tNorm}`;

    if (t.source === 'upload') score += 80;
    if (t.source === 'deezer' || t.source === 'itunes') score += 40;

    if (tNorm === qNorm || aNorm === qNorm) score += 50;
    if (`${aNorm} ${tNorm}` === qNorm || `${tNorm} ${aNorm}` === qNorm) score += 70;

    for (const tok of qTokens) {
      if (aNorm.includes(tok)) score += 14;
      if (tNorm.includes(tok)) score += 14;
      if (full.includes(tok)) score += 4;
    }

    if (!wantsCover && isCoverOrBootleg(t)) score -= 120;
    if (!wantsAlt && isRemixOrAlt(t)) score -= 32;

    score -= idx * 0.4;
    return { t, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return dedupeTracks(scored.map((x) => x.t));
}

function dedupeTracks(tracks: Track[]): Track[] {
  const seen = new Set<string>();
  const out: Track[] = [];
  for (const t of tracks) {
    const key = t.isrc ? `isrc:${t.isrc}` : `${norm(t.artist)}::${norm(t.title)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

// ———————————————————————— Deezer Official Public Catalog Metadata ————————————————————————

type DeezerTrack = {
  id: number;
  title?: string;
  title_short?: string;
  duration?: number;
  rank?: number;
  isrc?: string;
  explicit_lyrics?: boolean;
  preview?: string; // official 30-second MP3 preview URL
  artist?: { id?: number; name?: string; picture_medium?: string; picture_xl?: string };
  album?: { id?: number; title?: string; cover_medium?: string; cover_big?: string; cover_xl?: string };
};

type DeezerArtist = {
  id: number;
  name: string;
  picture_medium?: string;
  picture_big?: string;
  picture_xl?: string;
  nb_fan?: number;
};

type DeezerAlbum = {
  id: number;
  title: string;
  cover_medium?: string;
  cover_big?: string;
  cover_xl?: string;
  release_date?: string;
  nb_tracks?: number;
  record_type?: string;
  artist?: { id?: number; name?: string };
  tracks?: { data?: DeezerTrack[] };
};

export function mapDeezerTrack(
  t: DeezerTrack,
  fallbackAlbum?: { id?: number; title?: string; cover_medium?: string; cover_big?: string; cover_xl?: string },
  fallbackArtist?: { id?: number; name?: string; picture_medium?: string; picture_xl?: string }
): Track {
  const album = t.album ?? fallbackAlbum;
  const artist = t.artist ?? fallbackArtist;
  return {
    id: `dz_${t.id}`,
    title: t.title ?? 'Без названия',
    artist: artist?.name ?? 'Неизвестный артист',
    artistId: artist?.id ? `dz_${artist.id}` : undefined,
    album: album?.title,
    albumId: album?.id ? `dz_${album.id}` : undefined,
    artwork: album?.cover_medium ?? artist?.picture_medium,
    artworkLarge: album?.cover_xl ?? album?.cover_big ?? album?.cover_medium,
    duration: Math.round(t.duration ?? 0),
    playCount: t.rank,
    isrc: t.isrc,
    explicit: t.explicit_lyrics,
    source: 'deezer',
    isFullAudio: false,
    previewUrl: t.preview ?? undefined,
  };
}

async function deezerFetch<T>(path: string, revalidate = 300): Promise<T> {
  const res = await fetch(`https://api.deezer.com${path}`, {
    next: { revalidate },
    headers: { Accept: 'application/json', 'Accept-Language': 'ru,en;q=0.9' },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Deezer HTTP ${res.status}`);
  return (await res.json()) as T;
}

// ———————————————————————— Apple iTunes Public Catalog Metadata ————————————————————————

type ItunesTrack = {
  trackId: number;
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  artworkUrl100?: string;
  trackTimeMillis?: number;
  primaryGenreName?: string;
  trackExplicitness?: string;
  previewUrl?: string; // official 30-second preview URL
};

function mapItunesTrack(t: ItunesTrack): Track {
  const art480 = t.artworkUrl100 ? t.artworkUrl100.replace('100x100bb', '480x480bb') : undefined;
  const art1000 = t.artworkUrl100 ? t.artworkUrl100.replace('100x100bb', '1000x1000bb') : undefined;
  return {
    id: `it_${t.trackId}`,
    title: t.trackName ?? 'Без названия',
    artist: t.artistName ?? 'Неизвестный артист',
    album: t.collectionName,
    artwork: art480,
    artworkLarge: art1000 ?? art480,
    duration: Math.round((t.trackTimeMillis ?? 0) / 1000),
    genre: t.primaryGenreName,
    explicit: t.trackExplicitness === 'explicit',
    source: 'itunes',
    isFullAudio: false,
    previewUrl: t.previewUrl ?? undefined,
  };
}

export async function searchItunesTracks(query: string, limit = 15): Promise<Track[]> {
  try {
    const params = new URLSearchParams({
      term: query,
      country: 'ru',
      entity: 'song',
      limit: String(limit),
    });
    const res = await fetch(`https://itunes.apple.com/search?${params.toString()}`, {
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { results?: ItunesTrack[] };
    return (data.results ?? []).map(mapItunesTrack);
  } catch {
    return [];
  }
}

// ———————————————————————— PostgreSQL Uploaded Tracks & Full-Track Resolutions ————————————————————————

export function mapUploadedRow(row: typeof uploadedTracks.$inferSelect): Track {
  return {
    id: `up_${row.id}`,
    title: row.title,
    artist: row.artist,
    album: row.album ?? 'Загруженные треки',
    artwork: row.artworkUrl ?? undefined,
    artworkLarge: row.artworkUrl ?? undefined,
    duration: row.duration || 0,
    source: 'upload',
    isFullAudio: true,
  };
}

export async function listUploadedTracks(limit = 50): Promise<Track[]> {
  try {
    const rows = await db.select().from(uploadedTracks).orderBy(desc(uploadedTracks.createdAt)).limit(limit);
    return rows.map(mapUploadedRow);
  } catch {
    return [];
  }
}

export async function searchUploadedTracks(query: string, limit = 15): Promise<Track[]> {
  try {
    const pattern = `%${query}%`;
    const rows = await db
      .select()
      .from(uploadedTracks)
      .where(or(ilike(uploadedTracks.title, pattern), ilike(uploadedTracks.artist, pattern)))
      .orderBy(desc(uploadedTracks.createdAt))
      .limit(limit);
    return rows.map(mapUploadedRow);
  } catch {
    return [];
  }
}

async function attachSavedResolutions(tracks: Track[]): Promise<Track[]> {
  if (!tracks.length) return tracks;
  try {
    const rows = await db.select().from(trackResolutions);
    if (!rows.length) return tracks;
    const map = new Map(rows.map((r) => [r.trackId, r]));
    return tracks.map((t) => {
      const hit = map.get(t.id);
      if (!hit) return t;
      const cands = Array.isArray(hit.youtubeCandidates) ? hit.youtubeCandidates : undefined;
      return {
        ...t,
        youtubeId: hit.youtubeId ?? cands?.[0] ?? t.youtubeId,
        youtubeCandidates: cands ?? (hit.youtubeId ? [hit.youtubeId] : t.youtubeCandidates),
        directAudioUrl: hit.directAudioUrl ?? t.directAudioUrl,
        isFullAudio: Boolean(hit.directAudioUrl) || t.isFullAudio,
      };
    });
  } catch {
    return tracks;
  }
}

// ———————————————————————— High-Level Catalog Endpoints ————————————————————————

export async function getRussiaTopTracks(limit = 18): Promise<Track[]> {
  try {
    const pl = await deezerFetch<{ tracks?: { data?: DeezerTrack[] } }>('/playlist/13640699121', 900);
    const raw = (pl.tracks?.data ?? []).map((t) => mapDeezerTrack(t));
    const clean = filterAndRankOriginals(raw, { originalsOnly: true }).slice(0, limit);
    if (clean.length >= 6) return attachSavedResolutions(clean);
  } catch {
    /* fallback below */
  }
  return getGlobalTopTracks(limit);
}

export async function getGlobalTopTracks(limit = 18): Promise<Track[]> {
  const data = await deezerFetch<{ data?: DeezerTrack[] }>(`/chart/0/tracks?limit=${Math.min(limit + 10, 50)}`, 600);
  const raw = (data.data ?? []).map((t) => mapDeezerTrack(t));
  return attachSavedResolutions(filterAndRankOriginals(raw, { originalsOnly: true }).slice(0, limit));
}

export async function getGenreTracks(deezerGenreId: number, limit = 35): Promise<Track[]> {
  const data = await deezerFetch<{ data?: DeezerTrack[] }>(
    `/chart/${deezerGenreId}/tracks?limit=${Math.min(limit + 10, 60)}`,
    600
  );
  const raw = (data.data ?? []).map((t) => mapDeezerTrack(t));
  return attachSavedResolutions(filterAndRankOriginals(raw, { originalsOnly: true }).slice(0, limit));
}

export async function getFeaturedArtists(): Promise<ArtistSummary[]> {
  const settled = await Promise.allSettled<ArtistSummary>(
    FEATURED_ARTIST_IDS.map(async ({ id }): Promise<ArtistSummary> => {
      const rawId = id.replace(/^dz_/, '');
      const a = await deezerFetch<DeezerArtist>(`/artist/${rawId}`, 3600);
      return {
        id: `dz_${a.id}`,
        name: a.name,
        picture: a.picture_medium,
        pictureLarge: a.picture_xl ?? a.picture_big ?? a.picture_medium,
        fans: a.nb_fan,
      };
    })
  );
  const out: ArtistSummary[] = [];
  for (const r of settled) {
    if (r.status === 'fulfilled') out.push(r.value);
  }
  return out;
}

export async function getArtistDetail(prefixedId: string): Promise<ArtistDetail | null> {
  const rawId = prefixedId.replace(/^dz_/, '');
  if (!/^\d+$/.test(rawId)) return null;
  try {
    const [artistRaw, topRaw, albumsRaw] = await Promise.all([
      deezerFetch<DeezerArtist>(`/artist/${rawId}`, 1800),
      deezerFetch<{ data?: DeezerTrack[] }>(`/artist/${rawId}/top?limit=35`, 900),
      deezerFetch<{ data?: DeezerAlbum[] }>(`/artist/${rawId}/albums?limit=24`, 1800),
    ]);
    if (!artistRaw?.id) return null;

    const artist: ArtistSummary = {
      id: `dz_${artistRaw.id}`,
      name: artistRaw.name,
      picture: artistRaw.picture_medium,
      pictureLarge: artistRaw.picture_xl ?? artistRaw.picture_big ?? artistRaw.picture_medium,
      fans: artistRaw.nb_fan,
    };

    const topTracks = await attachSavedResolutions(
      dedupeTracks(
        (topRaw.data ?? []).map((t) => mapDeezerTrack(t, undefined, { id: artistRaw.id, name: artistRaw.name }))
      )
    );

    const seenTitles = new Set<string>();
    const albums: AlbumSummary[] = [];
    for (const al of albumsRaw.data ?? []) {
      const k = norm(al.title);
      if (seenTitles.has(k)) continue;
      seenTitles.add(k);
      albums.push({
        id: `dz_${al.id}`,
        title: al.title,
        artist: artistRaw.name,
        artistId: artist.id,
        cover: al.cover_medium,
        coverLarge: al.cover_xl ?? al.cover_big ?? al.cover_medium,
        releaseDate: al.release_date,
        trackCount: al.nb_tracks,
      });
    }

    return { artist, topTracks, albums };
  } catch {
    return null;
  }
}

export async function getAlbumDetail(prefixedId: string): Promise<AlbumDetail | null> {
  const rawId = prefixedId.replace(/^dz_/, '');
  if (!/^\d+$/.test(rawId)) return null;
  try {
    const al = await deezerFetch<DeezerAlbum>(`/album/${rawId}`, 1800);
    if (!al?.id) return null;

    const album: AlbumSummary = {
      id: `dz_${al.id}`,
      title: al.title,
      artist: al.artist?.name ?? 'Артист',
      artistId: al.artist?.id ? `dz_${al.artist.id}` : undefined,
      cover: al.cover_medium,
      coverLarge: al.cover_xl ?? al.cover_big ?? al.cover_medium,
      releaseDate: al.release_date,
      trackCount: al.nb_tracks,
    };

    const tracks = await attachSavedResolutions(
      (al.tracks?.data ?? []).map((t) =>
        mapDeezerTrack(
          t,
          { id: al.id, title: al.title, cover_medium: al.cover_medium, cover_xl: al.cover_xl ?? al.cover_big },
          al.artist
        )
      )
    );

    return { album, tracks };
  } catch {
    return null;
  }
}

export async function searchUnifiedCatalog(
  query: string,
  opts: { originalsOnly?: boolean; includeIndie?: boolean } = {}
): Promise<{
  tracks: Track[];
  artists: ArtistSummary[];
  albums: AlbumSummary[];
  indieTracks: Track[];
}> {
  const q = query.trim();
  if (!q) return { tracks: [], artists: [], albums: [], indieTracks: [] };
  const originalsOnly = opts.originalsOnly ?? true;

  const [uploadedRes, dzTracksRes, itTracksRes, dzArtistsRes, dzAlbumsRes, audiusRes] = await Promise.allSettled([
    searchUploadedTracks(q, 10),
    deezerFetch<{ data?: DeezerTrack[] }>(`/search?q=${encodeURIComponent(q)}&limit=25`, 180),
    searchItunesTracks(q, 15),
    deezerFetch<{ data?: DeezerArtist[] }>(`/search/artist?q=${encodeURIComponent(q)}&limit=8`, 300),
    deezerFetch<{ data?: DeezerAlbum[] }>(`/search/album?q=${encodeURIComponent(q)}&limit=8`, 300),
    opts.includeIndie !== false ? searchAudiusTracks(q, 15) : Promise.resolve([]),
  ]);

  const uploaded = uploadedRes.status === 'fulfilled' ? uploadedRes.value : [];
  const dzTracks =
    dzTracksRes.status === 'fulfilled' ? (dzTracksRes.value.data ?? []).map((t) => mapDeezerTrack(t)) : [];
  const itTracks = itTracksRes.status === 'fulfilled' ? itTracksRes.value : [];

  const mergedStudio = filterAndRankOriginals([...uploaded, ...dzTracks, ...itTracks], {
    query: q,
    originalsOnly,
  }).slice(0, 35);

  const tracks = await attachSavedResolutions(mergedStudio);

  const artists: ArtistSummary[] =
    dzArtistsRes.status === 'fulfilled'
      ? (dzArtistsRes.value.data ?? [])
          .filter((a) => !originalsOnly || !/cover|tribute|karaoke|трибьют|кавер/i.test(a.name))
          .slice(0, 8)
          .map((a) => ({
            id: `dz_${a.id}`,
            name: a.name,
            picture: a.picture_medium,
            pictureLarge: a.picture_xl ?? a.picture_big ?? a.picture_medium,
            fans: a.nb_fan,
          }))
      : [];

  const albums: AlbumSummary[] =
    dzAlbumsRes.status === 'fulfilled'
      ? (dzAlbumsRes.value.data ?? [])
          .filter(
            (al) =>
              !originalsOnly ||
              !/cover|tribute|karaoke|lullaby|8-bit|трибьют|кавер/i.test(`${al.title} ${al.artist?.name ?? ''}`)
          )
          .slice(0, 8)
          .map((al) => ({
            id: `dz_${al.id}`,
            title: al.title,
            artist: al.artist?.name ?? 'Артист',
            artistId: al.artist?.id ? `dz_${al.artist.id}` : undefined,
            cover: al.cover_medium,
            coverLarge: al.cover_xl ?? al.cover_big ?? al.cover_medium,
            releaseDate: al.release_date,
            trackCount: al.nb_tracks,
          }))
      : [];

  const rawIndie = audiusRes.status === 'fulfilled' ? audiusRes.value : [];
  const indieTracks = filterAndRankOriginals(rawIndie, { query: q, originalsOnly }).slice(0, 15);

  return { tracks, artists, albums, indieTracks };
}

// ———————————————————————— Universal Full-Length Track Resolver (Zero 30s Previews) ————————————————————————

export function extractYoutubeId(input?: string | null): string | null {
  return extractYoutubeVideoId(input);
}

function parseDurationString(s?: string): number {
  if (!s) return 0;
  const parts = s
    .trim()
    .split(':')
    .map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

const YT_HARD_BAD =
  /\b(cover|кавер|перепев\w*|karaoke|караоке|tribute|трибьют|reaction|реакция|урок|разбор|tutorial|lesson|8[- ]?bit|nightcore|teaser|snippet|preview|отрывок|shorts|минус|минусовка|instrumental|ai\s+(?:cover|version)|midi|parody|пародия)\b/i;

/**
 * Live / acoustic / remixed / re-recorded renditions.
 * NOTE: standalone "(Live)", "[Live]", "- Live" must be caught too — otherwise an official
 * VEVO live performance can outrank the real studio recording.
 */
const YT_ALT_VERSION = new RegExp(
  [
    '[\\(\\[]\\s*live\\b',
    '[-–—]\\s*live\\b',
    '\\blive\\s+(?:at|in|from|on|version|performance|session|show|concert|acoustic)\\b',
    '\\b(?:концерт\\w*|лайв|вживую)\\b',
    '\\b(?:acoustic|акустик\\w*|unplugged|stripped|piano\\s+version|orchestral|symphonic)\\b',
    '\\b(?:remix|ремикс|rework|remake|flip|bootleg|mashup|мэшап)\\b',
    '\\b(?:sped\\s*up|speed\\s*up|slowed|reverb|8d|16d|bass\\s*boosted|nightcore)\\b',
    '\\b(?:re-?record\\w*|перезапис\\w*|rerecorded)\\b',
    "\\b(?:taylor's\\s+version|demo|rough\\s+mix|alternate\\s+(?:take|version)|radio\\s+edit)\\b",
    '\\b(?:tour|festival|sessions?)\\b',
    '\\b(?:3d|8d|9d)\\s*audio\\b',
    '\\buse\\s+headphones?\\b',
    '\\b(?:surround|spatial|reverb\\s*mix)\\b',
  ].join('|'),
  'i'
);

/** Studio-audio indicators (auto-generated Topic "Art Tracks" are always the official master). */
const YT_STUDIO_HINT = /official\s+(?:audio|lyric)|\baudio\b|официальное\s+аудио|art\s*track/i;

/**
 * Removes edition/remaster/feature suffixes from a catalog title so search matching works.
 * "Would? (2022 Remaster)" -> "Would?"   |   "Numb (feat. Jay-Z)" -> "Numb"
 */
export function stripEditionSuffix(title: string): string {
  const cleaned = title
    .replace(
      /\s*[\(\[][^)\]]*\b(?:feat\.?|ft\.?|with|prod\.?|remaster(?:ed)?|ремастер\w*|reissue|anniversary|deluxe|edition|bonus|version\s+originale|explicit|clean|mono|stereo|single\s+version|album\s+version)\b[^)\]]*[\)\]]/gi,
      ''
    )
    .replace(/\s*[-–—]\s*\d{0,4}\s*remaster(?:ed)?\b.*$/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned || title;
}

type YTVideoRenderer = {
  videoId?: string;
  title?: { runs?: Array<{ text?: string }> };
  ownerText?: { runs?: Array<{ text?: string }> };
  lengthText?: { simpleText?: string };
};

/**
 * Searches YouTube for the exact full-length original studio song, matching track title words
 * and exact studio duration (rejecting <55s shorts/previews, covers, karaoke, and mismatched songs).
 */
export type YoutubeCandidate = { videoId: string; videoTitle: string; channel: string; score: number; duration?: number };

async function searchYoutubeFullTrackCandidates(params: {
  artist: string;
  title: string;
  duration?: number;
  fresh?: boolean;
}): Promise<YoutubeCandidate[]> {
  const { artist, title, duration = 0, fresh = false } = params;
  // Strip edition/remaster/feature suffixes ANYWHERE in the brackets, e.g. "Would? (2022 Remaster)".
  const cleanTitle = stripEditionSuffix(title);
  const primaryArtist = artist.split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0]?.trim() || artist;

  const titleWords = norm(cleanTitle)
    .split(' ')
    .filter((w) => w.length >= 2);
  const primaryArtistNorm = norm(primaryArtist);
  const reqText = `${artist} ${title}`;
  const wantBad = YT_HARD_BAD.test(reqText);
  const wantAlt = YT_ALT_VERSION.test(reqText);

  // Independent formulations reach Topic/VEVO/official-audio entries that one query may miss.
  const queries = Array.from(
    new Set([
      `${artist} - ${cleanTitle} official audio`,
      `${artist} ${cleanTitle} Topic`,
      `"${primaryArtist}" "${cleanTitle}" audio`,
      `${primaryArtist} ${cleanTitle}`,
    ])
  );

  type YTSearchResponse = {
    contents?: {
      twoColumnSearchResultsRenderer?: {
        primaryContents?: {
          sectionListRenderer?: {
            contents?: Array<{
              itemSectionRenderer?: { contents?: Array<{ videoRenderer?: YTVideoRenderer }> };
            }>;
          };
        };
      };
    };
  };

  const scored = new Map<string, YoutubeCandidate>();

  const scoreVideo = (v: YTVideoRenderer, queryIndex: number) => {
    if (!v.videoId) return;
    const vtitle = (v.title?.runs ?? []).map((r) => r.text ?? '').join('');
    const vchan = (v.ownerText?.runs ?? []).map((r) => r.text ?? '').join('');
    const vdur = parseDurationString(v.lengthText?.simpleText);

    if (vdur <= 0) return;
    const minAllowed = duration > 60 ? Math.max(55, Math.floor(duration * 0.65)) : 55;
    if (vdur < minAllowed) return;
    if (duration > 0 && vdur > Math.max(duration * 2.3, duration + 180)) return;

    const hay = `${vtitle} ${vchan}`;
    if (!wantBad && YT_HARD_BAD.test(hay)) return;

    const vtitleNorm = norm(vtitle);
    if (titleWords.length > 0) {
      const matchedWords = titleWords.filter((w) => vtitleNorm.includes(w)).length;
      const minRequired = titleWords.length <= 2 ? titleWords.length : Math.ceil(titleWords.length * 0.5);
      if (matchedWords < minRequired) return;
    }

    let score = 12 - queryIndex * 2;

    // Live / acoustic / remix renditions must NEVER outrank the studio master.
    const isAltVersion = YT_ALT_VERSION.test(hay);
    if (isAltVersion && !wantAlt) score -= 260;

    if (duration > 0) {
      const diff = Math.abs(vdur - duration);
      if (diff <= 3) score += 85;
      else if (diff <= 8) score += 60;
      else if (diff <= 15) score += 32;
      else if (diff <= 30) score -= 20;
      else score -= Math.min(diff * 2, 150);
    }

    const vchanNorm = norm(vchan);
    const isTopic = /\s-\s*topic$/i.test(vchan.trim());
    const isVevo = /vevo$/i.test(vchan.trim());
    const artistOwnsChannel = Boolean(primaryArtistNorm) && vchanNorm.includes(primaryArtistNorm);

    // Auto-generated "Art Tracks" carry the bare song title with no artist prefix/suffix
    // and always contain the exact licensed studio master.
    const isArtTrack = vtitleNorm === norm(cleanTitle);

    // CRITICAL: the artist name MUST appear somewhere in the video title or channel name.
    // Without this, "Хаски - Живая вода" picks Наутилус's identically-named track.
    const hayNorm = `${vtitleNorm} ${vchanNorm}`;
    // Support transliteration (Кино→Kino, Баста→Basta) so Topic channels still match.
    const artistTranslit = transliterate(primaryArtistNorm);
    const artistFoundInHay = Boolean(
      primaryArtistNorm &&
        primaryArtistNorm.length >= 2 &&
        (hayNorm.includes(primaryArtistNorm) ||
          hayNorm.includes(artistTranslit) ||
          transliterate(hayNorm).includes(artistTranslit) ||
          primaryArtistNorm
            .split(' ')
            .filter((w) => w.length >= 3)
            .every((w) => hayNorm.includes(w) || hayNorm.includes(transliterate(w))))
    );
    if (!artistFoundInHay && primaryArtistNorm.length >= 3) {
      score -= 400; // Wrong artist entirely — must never win
    }

    if (isTopic || isArtTrack) score += 95;
    else if (isVevo) score += 40;
    if (artistOwnsChannel) score += 34;
    if (!isTopic && !isArtTrack && !isVevo && !artistOwnsChannel) score -= 45;
    if (primaryArtistNorm && vtitleNorm.includes(primaryArtistNorm)) score += 16;
    if (YT_STUDIO_HINT.test(vtitle)) score += 32;
    if (/official\s+(?:music\s+)?video/i.test(vtitle)) score += 10;
    if (vtitleNorm.includes(norm(cleanTitle))) score += 30;

    // Penalise noisy titles with many extra words (usually fan edits / compilations).
    const extraWords = vtitleNorm.split(' ').filter((w) => w.length > 2 && !titleWords.includes(w)).length;
    if (extraWords > 6) score -= (extraWords - 6) * 8;

    const prev = scored.get(v.videoId);
    if (!prev || score > prev.score) {
      scored.set(v.videoId, { videoId: v.videoId, videoTitle: vtitle, channel: vchan, score });
    }
  };

  const results = await Promise.allSettled(
    queries.map(async (query, queryIndex) => {
      const res = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent':
            'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        },
        body: JSON.stringify({
          context: {
            client: {
              clientName: 'WEB',
              clientVersion: '2.20250101.00.00',
              hl: 'ru',
              gl: 'US',
            },
          },
          query,
        }),
        ...(fresh ? { cache: 'no-store' as const } : { next: { revalidate: 86400 } }),
        signal: AbortSignal.timeout(7500),
      });
      if (!res.ok) return;
      const data = (await res.json()) as YTSearchResponse;
      const sections =
        data.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents ?? [];
      for (const sec of sections) {
        for (const item of sec.itemSectionRenderer?.contents ?? []) {
          if (item.videoRenderer) scoreVideo(item.videoRenderer, queryIndex);
        }
      }
    })
  );
  void results;

  return Array.from(scored.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, 12);
}

/**
 * Checks Internet Archive's official public API for a verified FULL-LENGTH studio MP3/M4A
 * (strictly rejecting live bootlegs, concerts, covers, samples, previews, and duration mismatches).
 */
async function findVerifiedArchiveStudioMp3(params: {
  artist: string;
  title: string;
  duration?: number;
}): Promise<string | null> {
  const { artist, title, duration = 0 } = params;
  const primaryArtist = artist.split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0]?.trim() || artist;
  const cleanTitle =
    title.replace(/\s*[\(\[](?:feat\.?|ft\.?|with|remaster|deluxe)[^\)\]]*[\)\]]/gi, '').trim() || title;

  const tNorm = norm(cleanTitle);
  const aNorm = norm(primaryArtist);
  if (!tNorm || !aNorm) return null;

  const q = `mediatype:(audio) AND -access-restricted-item:(true) AND ("${cleanTitle}") AND ("${primaryArtist}")`;
  const searchParams = new URLSearchParams({
    q,
    'sort[]': 'downloads desc',
    rows: '4',
    output: 'json',
  });
  searchParams.append('fl[]', 'identifier');
  searchParams.append('fl[]', 'title');
  searchParams.append('fl[]', 'creator');

  try {
    const res = await fetch(`https://archive.org/advancedsearch.php?${searchParams.toString()}`, {
      next: { revalidate: 86400 },
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      response?: { docs?: Array<{ identifier?: string; title?: string; creator?: string | string[] }> };
    };
    const docs = data.response?.docs ?? [];
    const rejectRe =
      /\b(cover|кавер|karaoke|караоке|аудиокнига|audiobook|midi|tribute|трибьют|live|concert|bootleg|sample|preview|mix|yearmix|instrumental|минусовка|acapella|remake)\b|\d{4}-\d{2}-\d{2}/i;

    for (const doc of docs) {
      const ident = doc.identifier;
      if (!ident) continue;
      const creatorStr = Array.isArray(doc.creator) ? doc.creator.join(' ') : (doc.creator ?? '');
      const docMetaRaw = `${ident} ${doc.title ?? ''} ${creatorStr}`;
      if (rejectRe.test(docMetaRaw)) continue;
      const docMetaNorm = norm(docMetaRaw);
      if (!docMetaNorm.includes(aNorm)) continue;

      const filesRes = await fetch(`https://archive.org/metadata/${encodeURIComponent(ident)}/files`, {
        next: { revalidate: 86400 },
        signal: AbortSignal.timeout(4000),
      });
      if (!filesRes.ok) continue;
      const filesJson = (await filesRes.json()) as {
        result?: Array<{ name?: string; title?: string; length?: string }>;
      };
      for (const f of filesJson.result ?? []) {
        const fname = f.name ?? '';
        if (!/\.(mp3|m4a)$/i.test(fname)) continue;
        const fRaw = `${fname} ${f.title ?? ''}`;
        if (rejectRe.test(fRaw)) continue;
        if (!norm(fRaw).includes(tNorm)) continue;

        const flen = parseFloat(f.length ?? '0');
        if (!Number.isFinite(flen) || flen < 60) continue;
        if (duration > 45 && Math.abs(flen - duration) > 12) continue;

        const encodedPath = fname
          .split('/')
          .map((seg) => encodeURIComponent(seg))
          .join('/');
        return `https://archive.org/download/${encodeURIComponent(ident)}/${encodedPath}`;
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Resolves a FULL-LENGTH playback source for any catalog track (NEVER a 30-second preview):
 * - Checks PostgreSQL cache / user-linked audio
 * - Checks uploaded tracks in PostgreSQL
 * - Resolves ranked full-length YouTube candidates (exact studio duration + official audio)
 *   AND checks verified full-length studio MP3 on Internet Archive in parallel.
 */
export async function resolveOfficialFullTrack(params: {
  trackId: string;
  artist: string;
  title: string;
  duration?: number;
  isrc?: string;
  /** Ignore cached candidates and search the internet again (used after stale/blocked sources fail). */
  forceRefresh?: boolean;
}): Promise<{
  youtubeId: string | null;
  youtubeCandidates: string[];
  directAudioUrl: string | null;
  source: string;
  versionLabel: string | null;
}> {
  const { trackId, artist, title, duration = 0, forceRefresh = false } = params;

  // Helper: push YouTube video ID into candidates list (avoid duplicates)
  const pushVid = (vid?: string | null) => {
    if (!vid || candidates.includes(vid)) return;
    candidates.push(vid);
  };

  // Any automatic resolution created BEFORE this point is considered stale and will be rebuilt.
  // This is what fixes Vercel installations that still use old wrong mappings from Supabase.
  const AUTO_RESOLUTION_EPOCH = new Date('2026-11-27T22:40:00.000Z');

  // 1. Check PostgreSQL cache / user-linked entry
  // User-provided direct URLs are always respected; auto-generated candidates can be force-refreshed.
  try {
    const existing = await db
      .select()
      .from(trackResolutions)
      .where(eq(trackResolutions.trackId, trackId))
      .limit(1);
    const hit = existing[0];
    const userLinked = hit?.source === 'user' || hit?.source === 'user_upload';
    const staleAuto = Boolean(hit && !userLinked && hit.updatedAt < AUTO_RESOLUTION_EPOCH);
    if (
      hit &&
      !staleAuto &&
      (!forceRefresh || userLinked) &&
      (hit.directAudioUrl || hit.youtubeId || (hit.youtubeCandidates && hit.youtubeCandidates.length > 0))
    ) {
      const cands =
        hit.youtubeCandidates && hit.youtubeCandidates.length > 0
          ? hit.youtubeCandidates
          : hit.youtubeId
            ? [hit.youtubeId]
            : [];
      return {
        youtubeId: hit.youtubeId ?? cands[0] ?? null,
        youtubeCandidates: cands,
        directAudioUrl: hit.directAudioUrl,
        source: hit.source,
        versionLabel: hit.versionLabel ?? null,
      };
    }
  } catch {
    /* continue */
  }

  // 2. Check if user uploaded this exact full track into PostgreSQL
  try {
    const upMatches = await searchUploadedTracks(title, 5);
    const exactUp = upMatches.find(
      (u) => norm(u.title) === norm(title) && (norm(u.artist).includes(norm(artist)) || norm(artist).includes(norm(u.artist)))
    );
    if (exactUp) {
      const directAudioUrl = `/api/stream/${exactUp.id}`;
      return { youtubeId: null, youtubeCandidates: [], directAudioUrl, source: 'uploaded', versionLabel: null };
    }
  } catch {
    /* continue */
  }

  const cleanTitle = stripEditionSuffix(title);
  const primaryArtist = artist.split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0]?.trim() || artist;

  // ──────────────────────────────────────────────────────────────────────
  // LEVEL 1: Exact studio "${artist} - ${title} official audio" ±6s tolerance
  // ──────────────────────────────────────────────────────────────────────
  let level1Result: YoutubeCandidate | null = null;

  if (duration > 0) {
    const level1Candidates = await searchYoutubeFullTrackCandidates({
      artist,
      title,
      duration,
      fresh: forceRefresh,
    });

    const level1Filtered = level1Candidates.filter((v) => {
      const hay = `${v.videoTitle} ${v.channel}`;
      if (YT_HARD_BAD.test(hay)) return false;
      if (duration > 0) {
        const vdur = parseDurationString(v.videoTitle);
        if (vdur <= 0) return false;
        const diff = Math.abs(vdur - duration);
        if (diff > 6) return false;
      }
      const isArtTrack = v.videoTitle && norm(v.videoTitle) === norm(cleanTitle);
      const hasStudioHint = YT_STUDIO_HINT.test(v.videoTitle);
      if (!isArtTrack && !hasStudioHint) return false;
      const primaryArtistNorm = norm(primaryArtist);
      const artistFound = Boolean(
        primaryArtistNorm &&
          primaryArtistNorm.length >= 3 &&
          (hay.includes(primaryArtistNorm) || hay.includes(transliterate(primaryArtistNorm)))
      );
      if (!artistFound) return false;
      return true;
    });

    if (level1Filtered.length > 0) {
      level1Filtered.sort((a, b) => b.score - a.score);
      level1Result = level1Filtered[0];
    }
  }

  // ──────────────────────────────────────────────────────────────────────
  // LEVEL 2: Expanded search "${artist} - ${title}" and "${artist} ${title} audio" ±25s tolerance
  //          Allow non-Topic channels, exclude explicit karaoke/nightcore/slowed (unless in original name)
  // ──────────────────────────────────────────────────────────────────────
  let level2Result: YoutubeCandidate | null = null;

  const level2Queries = new Set<string>();
  level2Queries.add(`${primaryArtist} - ${cleanTitle}`);
  level2Queries.add(`${primaryArtist} ${cleanTitle} audio`);
  level2Queries.add(`${primaryArtist} ${cleanTitle}`);

  for (const query of level2Queries) {
    const level2Candidates = await searchYoutubeFullTrackCandidates({
      artist,
      title,
      duration,
      fresh: forceRefresh,
    });

    const filtered = level2Candidates.filter((v) => {
      const hay = `${v.videoTitle} ${v.channel}`;
      const originalText = `${artist} ${title}`.toLowerCase();
      const isExcludedPattern = /\b(cover|кавер|karaoke|караоке|nightcore|slowed|8[-]?bit)\b/i.test(hay);
      if (isExcludedPattern) {
        const originalHasExcluded = /\b(cover|кавер|karaoke|караоке|nightcore|slowed|8[-]?bit)\b/i.test(originalText);
        if (!originalHasExcluded) return false;
      }
      if (duration > 0) {
        const vdur = parseDurationString(v.videoTitle);
        if (vdur > 0) {
          const diff = Math.abs(vdur - duration);
          if (diff > 25) return false;
        }
      }
      if (YT_HARD_BAD.test(hay)) return false;
      const primaryArtistNorm = norm(primaryArtist);
      const artistFound = Boolean(
        primaryArtistNorm &&
          primaryArtistNorm.length >= 3 &&
          (hay.includes(primaryArtistNorm) || hay.includes(transliterate(primaryArtistNorm)))
      );
      if (!artistFound) return false;
      return true;
    });

    if (filtered.length > 0) {
      filtered.sort((a, b) => b.score - a.score);
      level2Result = filtered[0];
      break;
    }
  }

  // ──────────────────────────────────────────────────────────────────────
  // LEVEL 3: Maximum coverage for rare/lost releases
  //          If duration === 0 or first two levels failed: take first relevant result
  //          for "${artist} ${title}" ignoring duration check
  // ──────────────────────────────────────────────────────────────────────
  let level3Result: YoutubeCandidate | null = null;

  if (duration === 0 || level1Result === null || level2Result === null) {
    const level3Candidates = await searchYoutubeFullTrackCandidates({
      artist,
      title,
      duration: 0,
      fresh: forceRefresh,
    });

    const filtered = level3Candidates.filter((v) => {
      const hay = `${v.videoTitle} ${v.channel}`;
      const primaryArtistNorm = norm(primaryArtist);
      const cleanTitleNorm = norm(cleanTitle);
      const artistFound = Boolean(
        primaryArtistNorm &&
          primaryArtistNorm.length >= 3 &&
          (hay.includes(primaryArtistNorm) || hay.includes(transliterate(primaryArtistNorm)))
      );
      if (!artistFound) return false;
      const titleWords = cleanTitleNorm.split(' ').filter((w) => w.length >= 2);
      if (titleWords.length === 0) return true;
      const hasTitleWord = titleWords.some((w) => hay.includes(w));
      if (!hasTitleWord) return false;
      if (YT_HARD_BAD.test(hay)) return false;
      return true;
    });

    if (filtered.length > 0) {
      filtered.sort((a, b) => b.score - a.score);
      level3Result = filtered[0];
    }
  }
/* Level results already built above; skip old MusicBrainz/candidate logic */
  /* pushVid removed — level-based search handles candidate selection above */

  /* Old ytSearchRes/tadbRes processing removed — level-based search handles candidate selection above */
    try {
      const mbHeaders = { 'User-Agent': 'PulseMusicApp/4.0 (https://pulse.music.local)' };
    let recordingIds: string[] = [];
const pushVid = (id: string | null) => { if (id && !candidates.includes(id)) candidates.push(id); };

    if (params.isrc) {
      const mbIsrc = await fetch(
        `https://musicbrainz.org/ws/2/isrc/${encodeURIComponent(params.isrc)}?inc=url-rels&fmt=json`,
        {
          headers: mbHeaders,
          ...(forceRefresh ? { cache: 'no-store' as const } : { next: { revalidate: 86400 } }),
          signal: AbortSignal.timeout(5000),
        }
      );
      if (mbIsrc.ok) {
        const mb = (await mbIsrc.json()) as {
          recordings?: Array<{ id?: string; relations?: Array<{ url?: { resource?: string } }> }>;
        };
        for (const rec of mb.recordings ?? []) {
          if (rec.id) recordingIds.push(rec.id);
          for (const rel of rec.relations ?? []) pushVid(extractYoutubeId(rel.url?.resource));
        }
      }
    }

    // If ISRC is absent / incomplete, search exact recording + artist and inspect top matches.
    if (recordingIds.length === 0) {
      const query = `recording:"${cleanTitle.replace(/"/g, '')}" AND artist:"${primaryArtist.replace(/"/g, '')}"`;
      const mbSearch = await fetch(
        `https://musicbrainz.org/ws/2/recording?query=${encodeURIComponent(query)}&limit=3&fmt=json`,
        {
          headers: mbHeaders,
          ...(forceRefresh ? { cache: 'no-store' as const } : { next: { revalidate: 86400 } }),
          signal: AbortSignal.timeout(5000),
        }
      );
      if (mbSearch.ok) {
        const found = (await mbSearch.json()) as { recordings?: Array<{ id?: string; score?: number }> };
        recordingIds = (found.recordings ?? [])
          .filter((r) => (r.score ?? 0) >= 90 && Boolean(r.id))
          .map((r) => r.id as string)
          .slice(0, 2);
      }
    }

    for (const recId of recordingIds.slice(0, 2)) {
      const detail = await fetch(
        `https://musicbrainz.org/ws/2/recording/${encodeURIComponent(recId)}?inc=url-rels&fmt=json`,
        {
          headers: mbHeaders,
          ...(forceRefresh ? { cache: 'no-store' as const } : { next: { revalidate: 86400 } }),
          signal: AbortSignal.timeout(5000),
        }
      );
      if (!detail.ok) continue;
      const rec = (await detail.json()) as { relations?: Array<{ url?: { resource?: string } }> };
      for (const rel of rec.relations ?? []) pushVid(extractYoutubeId(rel.url?.resource));
    }
  } catch {
      /* MusicBrainz unavailable — regular search candidates still work */
      }

  // Build final result from best available level
  const candidates: string[] = [];
  const candidateVersions = new Map<string, string | null>();
  let youtubeId: string | null = null;
  let resolvedSource = 'none';
  let versionLabel: string | null = null;

  const levelResults = [level1Result, level2Result, level3Result].filter(
    (r): r is YoutubeCandidate => r !== null
  );

  for (const v of levelResults) {
    candidates.push(v.videoId);
    const askedAlternate = requestedAlternate(title, artist);
    const found = detectVersion(v.videoTitle, v.channel);
    candidateVersions.set(v.videoId, askedAlternate || found.kind === 'studio' ? null : found.label);
  }

  if (candidates.length > 0) {
    youtubeId = candidates[0];
    versionLabel = candidateVersions.get(youtubeId) ?? null;
    resolvedSource = 'youtube_full';
  }

  

  // Cache the resolution
  if (youtubeId || levelResults.length > 0) {
    try {
      await db.insert(trackResolutions).values({
        trackId,
        youtubeId,
        youtubeCandidates: candidates,
        source: resolvedSource,
        versionLabel,
        updatedAt: new Date(),
      }).onConflictDoUpdate({
        target: trackResolutions.trackId,
        set: {
          youtubeId,
          youtubeCandidates: candidates,
          source: resolvedSource,
          versionLabel,
          updatedAt: new Date(),
        },
      });
    } catch {
      /* ignore */
    }
  return {
    youtubeId: youtubeId,
    youtubeCandidates: candidates,
    directAudioUrl: null,
    source: resolvedSource,
    versionLabel,
  };
}
  return {
    youtubeId: null,
    youtubeCandidates: [],
    directAudioUrl: null,
    source: 'none',
    versionLabel: null,
  };

}
/**
 * Resolves a verified FULL-LENGTH direct audio stream URL (never a 30-second preview!)
 * for `/api/stream/[id]` when downloading or streaming direct MP3s.
 */
export async function resolveDirectFullAudioForStream(params: {
  trackId: string;
  artist?: string;
  title?: string;
  duration?: number;
}): Promise<string | null> {
  const { trackId } = params;
  let { artist = '', title = '', duration = 0 } = params;

  // Check DB first
  try {
    const linked = await db.select().from(trackResolutions).where(eq(trackResolutions.trackId, trackId)).limit(1);
    if (linked[0]?.directAudioUrl) return linked[0].directAudioUrl;
  } catch {
    /* ignore */
  }

  // Fetch metadata from Deezer / iTunes if artist or title missing
  if ((!artist || !title) && trackId.startsWith('dz_')) {
    try {
      const dz = await deezerFetch<DeezerTrack>(`/track/${encodeURIComponent(trackId.slice(3))}`, 3600);
      artist = dz.artist?.name ?? artist;
      title = dz.title ?? title;
      duration = Math.round(dz.duration ?? duration);
    } catch {
      /* ignore */
    }
  } else if ((!artist || !title) && trackId.startsWith('it_')) {
    try {
      const res = await fetch(`https://itunes.apple.com/lookup?id=${encodeURIComponent(trackId.slice(3))}&country=ru`, {
        next: { revalidate: 3600 },
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        const json = (await res.json()) as { results?: ItunesTrack[] };
        const it = json.results?.[0];
        if (it) {
          artist = it.artistName ?? artist;
          title = it.trackName ?? title;
          duration = Math.round((it.trackTimeMillis ?? 0) / 1000) || duration;
        }
      }
    } catch {
      /* ignore */
    }
  }

  if (!artist || !title) return null;

  // 1. Check verified Internet Archive studio full MP3 (used only for direct file download, not overwriting YT playback)
  const iaUrl = await findVerifiedArchiveStudioMp3({ artist, title, duration });
  if (iaUrl) {
    return iaUrl;
  }

  // 2. Check open Audius catalog for an exact artist + title + studio duration full MP3 (non-cover!)
  try {
    const auList = await searchAudiusTracks(`${artist} ${title}`, 8);
    const primaryArtistNorm = norm(artist.split(/,|&|\bfeat\.?\b/i)[0] ?? artist);
    const titleNorm = norm(title);
    const exactAu = auList.find((au) => {
      if (isCoverOrBootleg(au)) return false;
      if (au.duration < 60) return false;
      if (duration > 45 && Math.abs(au.duration - duration) > 12) return false;
      const auHay = `${norm(au.artist)} ${norm(au.title)}`;
      return auHay.includes(primaryArtistNorm) && norm(au.title).includes(titleNorm);
    });
    if (exactAu) {
      const rawAuId = exactAu.id.replace(/^au_/, '');
      const auStream = `${AUDIUS_HOSTS[0]}/v1/tracks/${encodeURIComponent(rawAuId)}/stream`;
      return auStream;
    }
  } catch {
    /* ignore */
  }

  return null;
}

/**
 * Resolves an official 30-second preview MP3 URL from Deezer or iTunes.
 * Used as the absolute last resort when no full-length source exists,
 * so the user hears a clip of the correct track instead of a wrong track or 404.
 */
export async function resolveOfficialPreview(params: {
  trackId: string;
  artist?: string;
  title?: string;
  duration?: number;
  isrc?: string;
}): Promise<{ previewUrl: string | null; source: 'deezer' | 'itunes' | null }> {
  const { trackId, artist = '', title = '', duration = 0, isrc } = params;

  // Try Deezer preview first (public API, no key required)
  if (trackId.startsWith('dz_')) {
    try {
      const dz = await deezerFetch<DeezerTrack>(`/track/${encodeURIComponent(trackId.slice(3))}`, 3600);
      if (dz?.preview) {
        return { previewUrl: dz.preview, source: 'deezer' };
      }
    } catch {
      /* ignore */
    }
  }

  // Try iTunes preview
  if (trackId.startsWith('it_')) {
    try {
      const res = await fetch(
        `https://itunes.apple.com/lookup?id=${encodeURIComponent(trackId.slice(3))}&country=ru`,
        { next: { revalidate: 3600 }, signal: AbortSignal.timeout(5000) }
      );
      if (res.ok) {
        const json = (await res.json()) as { results?: ItunesTrack[] };
        const it = json.results?.[0];
        if (it?.previewUrl) {
          return { previewUrl: it.previewUrl, source: 'itunes' };
        }
      }
    } catch {
      /* ignore */
    }
  }

  // Fallback: search Deezer by artist + title
  if (artist && title) {
    try {
      const res = await deezerFetch<{ data?: DeezerTrack[] }>(
        `/search?q=${encodeURIComponent(`${artist} ${title}`)}&limit=5`,
        180
      );
      const exact = res.data?.find((t) => {
        const tNorm = norm(t.title ?? '');
        const aNorm = norm(t.artist?.name ?? '');
        const qTitle = norm(title);
        const qArtist = norm(artist.split(/,|&|\bfeat\.?\b/i)[0] ?? artist);
        return (
          tNorm === qTitle ||
          tNorm.includes(qArtist) ||
          (qArtist.length >= 3 && aNorm.includes(qArtist))
        );
      });
      if (exact?.preview) {
        return { previewUrl: exact.preview, source: 'deezer' };
      }
    } catch {
      /* ignore */
    }
  }

  // Fallback: search iTunes by artist + title
  if (artist && title) {
    try {
      const searchParams = new URLSearchParams({
        term: `${artist} ${title}`,
        country: 'ru',
        entity: 'song',
        limit: '5',
      });
      const res = await fetch(`https://itunes.apple.com/search?${searchParams.toString()}`, {
        next: { revalidate: 180 },
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const json = (await res.json()) as { results?: ItunesTrack[] };
        const exact = json.results?.find((it) => {
          const tNorm = norm(it.trackName ?? '');
          const aNorm = norm(it.artistName ?? '');
          const qTitle = norm(title);
          const qArtist = norm(artist.split(/,|&|\bfeat\.?\b/i)[0] ?? artist);
          return tNorm === qTitle || (qArtist.length >= 3 && aNorm.includes(qArtist));
        });
        if (exact?.previewUrl) {
          return { previewUrl: exact.previewUrl, source: 'itunes' };
        }
      }
    } catch {
      /* ignore */
    }
  }

  return { previewUrl: null, source: null };
}
