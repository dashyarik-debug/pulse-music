import 'server-only';
import { studioPublication } from './studio';
import { masterFor } from './masters';
import { desc, eq, ilike, or, inArray, notInArray } from 'drizzle-orm';
import { db } from '@/db';
import { trackResolutions, uploadedTracks } from '@/db/schema';
import { FEATURED_ARTIST_IDS } from './genres';
import { matchOpenTrack, searchAudiusTracks } from './audius';
import { extractYoutubeVideoId } from './ss-youtube';
import {
  exactAlbumQuery,
  exactSongQuery,
  isAlternate,
  fitsDuration,
  stripEditionSuffix,
  studioScore,
} from './studio';
import type { AlbumDetail, AlbumSummary, ArtistDetail, ArtistSummary, Track } from './types';

// ———————————————————————— Anti-Cover & Original-Studio-First Engine ————————————————————————

export function isCoverOrBootleg(t: Pick<Track, 'title' | 'artist' | 'album'>) {
  return isAlternate(t.title, t.album, t.artist);
}
function studioTrack(t: Track) {
  return !isCoverOrBootleg(t) && ((t.source === 'upload' && !t.duration) || fitsDuration(t.duration, 0));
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
  opts: { query?: string; originalsOnly?: boolean } = {},
): Track[] {
  const query = opts.query ?? '';
  const originalsOnly = opts.originalsOnly ?? true;
  const filtered = tracks.filter(
    (t) => studioTrack(t) && (!originalsOnly || t.source !== 'upload' || Boolean(t.duration)),
  );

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

    if (isCoverOrBootleg(t)) score -= 120;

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
    const key = `${norm(t.artist)}::${norm(t.title)}`;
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
  fallbackAlbum?: {
    id?: number;
    title?: string;
    cover_medium?: string;
    cover_big?: string;
    cover_xl?: string;
  },
  fallbackArtist?: { id?: number; name?: string; picture_medium?: string; picture_xl?: string },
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
  };
}

async function deezerFetch<T>(path: string, revalidate = 300): Promise<T> {
  const res = await fetch(`https://api.deezer.com${path}`, {
    next: { revalidate },
    headers: { Accept: 'application/json', 'Accept-Language': 'ru,en;q=0.9' },
    signal: AbortSignal.timeout(4300),
  });
  if (!res.ok) throw new Error(`Deezer HTTP ${res.status}`);
  return (await res.json()) as T;
}

// ———————————————————————— Apple iTunes Public Catalog Metadata ————————————————————————

type ItunesTrack = {
  trackId: number;
  collectionId?: number;
  wrapperType?: string;
  trackCount?: number;
  releaseDate?: string;
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  artworkUrl100?: string;
  trackTimeMillis?: number;
  primaryGenreName?: string;
  trackExplicitness?: string;
};

function mapItunesTrack(t: ItunesTrack): Track {
  const art480 = t.artworkUrl100 ? t.artworkUrl100.replace('100x100bb', '480x480bb') : undefined;
  const art1000 = t.artworkUrl100 ? t.artworkUrl100.replace('100x100bb', '1000x1000bb') : undefined;
  return {
    id: `it_${t.trackId}`,
    title: t.trackName ?? 'Без названия',
    artist: t.artistName ?? 'Неизвестный артист',
    album: t.collectionName,
    albumId: t.collectionId ? `it_${t.collectionId}` : undefined,
    artwork: art480,
    artworkLarge: art1000 ?? art480,
    duration: Math.round((t.trackTimeMillis ?? 0) / 1000),
    genre: t.primaryGenreName,
    explicit: t.trackExplicitness === 'explicit',
    source: 'itunes',
    isFullAudio: false,
  };
}

export async function searchItunesTracks(query: string, limit = 15): Promise<Track[]> {
  try {
    const params = new URLSearchParams({
      term: query,
      country: /[а-яё]/i.test(query) ? 'ru' : 'us',
      entity: 'song',
      limit: String(limit),
    });
    const res = await fetch(`https://itunes.apple.com/search?${params.toString()}`, {
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(4000),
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
    isFullAudio: !row.fileName.startsWith('yt:'),
    ...(row.fileName.startsWith('yt:') ? { youtubeId: row.fileName.slice(3) } : {}),
  };
}

export async function listUploadedTracks(limit = 50): Promise<Track[]> {
  try {
    if (!process.env.DATABASE_URL) return [];
    const rows = await db.select().from(uploadedTracks).orderBy(desc(uploadedTracks.createdAt)).limit(limit);
    return rows.map(mapUploadedRow);
  } catch {
    return [];
  }
}

export async function searchUploadedTracks(query: string, limit = 15): Promise<Track[]> {
  try {
    if (!process.env.DATABASE_URL) return [];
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
  const masters = process.env.PULSE_PUBLIC_MASTERS;
  if (masters)
    tracks = tracks.map((t) => {
      const source = masterFor(t, masters);
      return source
        ? {
            ...t,
            isFullAudio: true,
            directAudioUrl: source.cache ? undefined : source.primary,
            licensed: true,
            downloadable: source.downloadable,
          }
        : t;
    });
  try {
    if (!process.env.DATABASE_URL) return tracks;
    const rows = await within(
      db
        .select()
        .from(trackResolutions)
        .where(
          inArray(
            trackResolutions.trackId,
            tracks.map((t) => t.id),
          ),
        )
        .execute(),
      750,
      [],
    );
    if (!rows.length) return tracks;
    const map = new Map(rows.map((r) => [r.trackId, r]));
    return tracks.map((t) => {
      const hit = map.get(t.id);
      if (t.licensed || !hit || !validResolution(hit)) return t;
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
  return [];
}

export async function getGlobalTopTracks(limit = 18): Promise<Track[]> {
  const data = await deezerFetch<{ data?: DeezerTrack[] }>(
    `/chart/0/tracks?limit=${Math.min(limit + 10, 50)}`,
    600,
  );
  const raw = (data.data ?? []).map((t) => mapDeezerTrack(t));
  return attachSavedResolutions(filterAndRankOriginals(raw, { originalsOnly: true }).slice(0, limit));
}

export async function getGenreTracks(deezerGenreId: number, limit = 35): Promise<Track[]> {
  const data = await deezerFetch<{ data?: DeezerTrack[] }>(
    `/chart/${deezerGenreId}/tracks?limit=${Math.min(limit + 10, 60)}`,
    600,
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
    }),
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
      filterAndRankOriginals(
        (topRaw.data ?? []).map((t) =>
          mapDeezerTrack(t, undefined, { id: artistRaw.id, name: artistRaw.name }),
        ),
      ),
    );

    const seenTitles = new Set<string>();
    const albums: AlbumSummary[] = [];
    for (const al of albumsRaw.data ?? []) {
      const k = norm(al.title) + (al.title.endsWith('+') ? '+' : '');
      if (isAlternate(al.title) || seenTitles.has(k)) continue;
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

function appleAlbum(row: ItunesTrack): AlbumSummary {
  return {
    id: 'it_' + row.collectionId,
    title: row.collectionName || 'Альбом',
    artist: row.artistName || 'Артист',
    cover: row.artworkUrl100?.replace('100x100bb', '400x400bb'),
    coverLarge: row.artworkUrl100?.replace('100x100bb', '1000x1000bb'),
    releaseDate: row.releaseDate,
    trackCount: row.trackCount,
  };
}
async function appleCatalog(path: string) {
  const res = await fetch('https://itunes.apple.com/' + path, {
    next: { revalidate: 600 },
    signal: AbortSignal.timeout(4200),
  });
  if (!res.ok) return [];
  return ((await res.json()) as { results?: ItunesTrack[] }).results || [];
}
async function searchAlbums(q: string) {
  const rows = await appleCatalog(
    'search?' + new URLSearchParams({ term: q, entity: 'album', limit: '12', country: 'us' }),
  );
  return rows
    .filter((r) => r.collectionId && r.collectionName && !isAlternate(r.collectionName, r.artistName))
    .map(appleAlbum);
}
export async function getAlbumDetail(prefixedId: string): Promise<AlbumDetail | null> {
  if (/^it_\d+$/.test(prefixedId)) {
    const rows = await appleCatalog(
      'lookup?id=' + prefixedId.slice(3) + '&entity=song&country=us&limit=200',
    ).catch(() => []);
    const album = rows.find((row) => row.wrapperType === 'collection');
    if (!album) return null;
    const songs = rows
      .filter((row) => row.trackId && row.wrapperType === 'track')
      .map(mapItunesTrack)
      .filter(studioTrack);
    return { album: appleAlbum(album), tracks: await attachSavedResolutions(songs) };
  }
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
          {
            id: al.id,
            title: al.title,
            cover_medium: al.cover_medium,
            cover_xl: al.cover_xl ?? al.cover_big,
          },
          al.artist,
        ),
      ),
    );

    return { album, tracks: tracks.filter(studioTrack) };
  } catch {
    return null;
  }
}

export async function searchUnifiedCatalog(
  query: string,
  opts: { originalsOnly?: boolean; includeIndie?: boolean } = {},
): Promise<{
  tracks: Track[];
  artists: ArtistSummary[];
  albums: AlbumSummary[];
  indieTracks: Track[];
}> {
  const q = query
    .replace(/\s+[–—-]\s+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
  if (!q) return { tracks: [], artists: [], albums: [], indieTracks: [] };
  const originalsOnly = opts.originalsOnly ?? true;

  const [uploadedRes, dzTracksRes, itTracksRes, dzArtistsRes, dzAlbumsRes, audiusRes, appleRes] =
    await Promise.allSettled([
      searchUploadedTracks(q, 10),
      deezerFetch<{ data?: DeezerTrack[] }>(`/search?q=${encodeURIComponent(q)}&limit=25`, 180),
      searchItunesTracks(q, 15),
      deezerFetch<{ data?: DeezerArtist[] }>(`/search/artist?q=${encodeURIComponent(q)}&limit=8`, 300),
      deezerFetch<{ data?: DeezerAlbum[] }>(`/search/album?q=${encodeURIComponent(q)}&limit=8`, 300),
      opts.includeIndie !== false ? within(searchAudiusTracks(q, 15), 2800, []) : Promise.resolve([]),
      searchAlbums(q),
    ]);

  const uploaded = uploadedRes.status === 'fulfilled' ? uploadedRes.value : [];
  const dzTracks =
    dzTracksRes.status === 'fulfilled' ? (dzTracksRes.value.data ?? []).map((t) => mapDeezerTrack(t)) : [];
  const itTracks = itTracksRes.status === 'fulfilled' ? itTracksRes.value : [];

  const mergedStudio = filterAndRankOriginals([...uploaded, ...dzTracks, ...itTracks], {
    query: q,
    originalsOnly,
  }).slice(0, 35);

  const resolved = attachSavedResolutions(mergedStudio);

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
          .filter((al) => !originalsOnly || !isAlternate(al.title, al.artist?.name))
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

  const albumKey = (artist: string, title: string) =>
    norm(artist + ' ' + title) + (title.endsWith('+') ? '+' : '');
  const known = new Set(albums.map((a) => albumKey(a.artist, a.title)));
  if (appleRes.status === 'fulfilled')
    for (const album of appleRes.value) {
      const key = albumKey(album.artist, album.title);
      if (!known.has(key)) albums.push(album);
      known.add(key);
    }
  const rank = (a: AlbumSummary) =>
    Number(exactAlbumQuery(q, a)) * 5 +
    Number(norm(a.artist + ' ' + a.title) === norm(q)) * 2 +
    Number(norm(a.title) === norm(q)) -
    Number(a.title.endsWith('+') && !q.endsWith('+')) * 0.2;
  albums.sort((a, b) => rank(b) - rank(a));
  // The text search often returns a deluxe reissue in popularity order.
  // When the whole query names one album, use its own ordered track list.
  const album = albums.find((a) => exactAlbumQuery(q, a));
  const exact = album ? await within(getAlbumDetail(album.id), 2200, null) : null;
  let tracks = await resolved;
  if (exact?.tracks.length) tracks = exact.tracks;
  const exactTitles = tracks.filter((t) => exactSongQuery(q, t));
  if (exactTitles.length && !album && originalsOnly) tracks = exactTitles;
  const rawIndie = audiusRes.status === 'fulfilled' ? audiusRes.value : [];
  const indieTracks = filterAndRankOriginals(rawIndie, { query: q, originalsOnly })
    .filter(
      (t) =>
        !originalsOnly ||
        !(exactTitles.length || album) ||
        tracks.some((track) => matchOpenTrack(track, [t])),
    )
    .slice(0, 15);

  const matched = tracks.map((track) => {
    if (track.isFullAudio || track.directAudioUrl) return track;
    const source = matchOpenTrack(track, indieTracks);
    return source
      ? { ...track, isFullAudio: true, audioId: source.id, downloadable: source.downloadable }
      : track;
  });
  const attached = new Set(matched.map((t) => t.audioId));
  return { tracks: matched, artists, albums, indieTracks: indieTracks.filter((t) => !attached.has(t.id)) };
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

type YTVideoRenderer = {
  videoId?: string;
  title?: { runs?: Array<{ text?: string }> };
  ownerText?: { runs?: Array<{ text?: string }> };
  lengthText?: { simpleText?: string };
};

/**
 * Searches YouTube for the exact full-length original studio song, matching track title words
 * and exact studio duration (rejecting ≤35s shorts/previews, covers, karaoke, and mismatched songs).
 */
export type YoutubeCandidate = { videoId: string; videoTitle: string; channel: string; score: number };

export async function searchYoutubeFullTrackCandidates(params: {
  recordingOnly?: boolean;
  artist: string;
  title: string;
  duration?: number;
  fresh?: boolean;
}): Promise<YoutubeCandidate[]> {
  const { artist, title, duration = 0, fresh = false } = params;
  // Strip edition/remaster/feature suffixes ANYWHERE in the brackets, e.g. "Would? (2022 Remaster)".
  const cleanTitle = stripEditionSuffix(title);
  const primaryArtist = artist.split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0]?.trim() || artist;

  // Independent formulations reach Topic/VEVO/official-audio entries that one query may miss.
  const queries = Array.from(
    new Set([
      `${artist} - ${cleanTitle} official audio`,
      `${artist} ${cleanTitle} Topic`,
      `"${primaryArtist}" "${cleanTitle}" audio`,
      `${primaryArtist} ${cleanTitle}`,
    ]),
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

    if (!/^[a-zA-Z0-9_-]{11}$/.test(v.videoId) || (params.recordingOnly && !studioPublication(vtitle, vchan)))
      return;
    const score = studioScore({ artist, title, duration }, vtitle, vchan, vdur) - queryIndex;
    if (score < 0) return;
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
        ...(fresh ? { cache: 'no-store' as const } : { next: { revalidate: 3600 } }),
        signal: AbortSignal.timeout(5200),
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
    }),
  );
  void results;

  // Use the existing Data API key only if the primary lookup found no match.
  // Search snippets have no duration, so validate the video details before ranking.
  const key = process.env.YOUTUBE_API_KEY;
  if (!scored.size && key) {
    const dataApi = async (endpoint: string, query: Record<string, string>) => {
      const url = new URL('https://www.googleapis.com/youtube/v3/' + endpoint);
      url.search = new URLSearchParams(query).toString();
      const res = await fetch(url, {
        headers: { 'X-Goog-Api-Key': key },
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(3500),
      });
      if (!res.ok) throw new Error('YouTube lookup unavailable');
      return res.json();
    };
    try {
      const search: { items?: { id?: { videoId?: string } }[] } = await dataApi('search', {
        q: queries[0],
        type: 'video',
        part: 'id',
        maxResults: '10',
        videoCategoryId: '10',
        videoEmbeddable: 'true',
      });
      const ids = (search.items ?? []).map((item) => item.id?.videoId).filter(Boolean);
      if (ids.length) {
        const details: {
          items?: Array<{
            id: string;
            snippet: { title: string; channelTitle: string; liveBroadcastContent?: string };
            contentDetails: { duration: string };
          }>;
        } = await dataApi('videos', { part: 'snippet,contentDetails', id: ids.join(',') });
        for (const item of details.items ?? []) {
          const time = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(item.contentDetails.duration);
          if (!time || item.snippet.liveBroadcastContent !== 'none') continue;
          scoreVideo(
            {
              videoId: item.id,
              title: { runs: [{ text: item.snippet.title }] },
              ownerText: { runs: [{ text: item.snippet.channelTitle }] },
              lengthText: {
                simpleText: time
                  .slice(1)
                  .map((part) => part || '0')
                  .join(':'),
              },
            },
            0,
          );
        }
      }
    } catch {
      // Missing quota or a failed external request must not block native playback.
    }
  }

  return Array.from(scored.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, 12);
}

export async function within<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms);
      }),
    ]);
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}
function validResolution(row: typeof trackResolutions.$inferSelect) {
  return (
    row.source === 'user' ||
    row.source === 'user_upload' ||
    (row.source === 'studio_v2' && !row.versionLabel && row.updatedAt.getTime() > Date.now() - 86400000)
  );
}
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

  // 1. Check PostgreSQL cache / user-linked entry
  // User-provided direct URLs are always respected; auto-generated candidates can be force-refreshed.
  try {
    const existing = !process.env.DATABASE_URL
      ? []
      : await db.select().from(trackResolutions).where(eq(trackResolutions.trackId, trackId)).limit(1);
    const hit = existing[0];
    const userLinked = hit?.source === 'user' || hit?.source === 'user_upload';
    if (
      hit &&
      validResolution(hit) &&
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

  const hits =
    artist && title && !isAlternate(title, artist)
      ? await searchYoutubeFullTrackCandidates({ artist, title, duration, fresh: forceRefresh })
      : [];
  const candidates = hits.map((v) => v.videoId);
  const youtubeId = candidates[0] ?? null;
  const directAudioUrl = null;
  const versionLabel = null;
  const resolvedSource = youtubeId ? 'studio_v2' : 'none';

  if (process.env.DATABASE_URL && youtubeId && /^(dz|it)_\d+$/.test(trackId)) {
    try {
      await db
        .insert(trackResolutions)
        .values({
          trackId,
          youtubeId,
          youtubeCandidates: candidates,
          directAudioUrl,
          source: resolvedSource,
          versionLabel,
        })
        .onConflictDoUpdate({
          target: trackResolutions.trackId,
          setWhere: notInArray(trackResolutions.source, ['user', 'user_upload']),
          set: {
            youtubeId,
            youtubeCandidates: candidates,
            directAudioUrl,
            source: resolvedSource,
            versionLabel,
            updatedAt: new Date(),
          },
        });
    } catch {
      /* ignore */
    }
  }

  return {
    youtubeId,
    youtubeCandidates: candidates,
    directAudioUrl,
    source: resolvedSource,
    versionLabel,
  };
}
