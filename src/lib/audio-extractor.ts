import 'server-only';
import { mkdir, readdir, rename, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { AUDIUS_HOSTS } from './audius';
import { isCoverOrBootleg, resolveDirectFullAudioForStream, resolveOfficialFullTrack } from './catalog';
import { extractYoutubeVideoId, parseYoutubeTrackMeta, toSsYoutubeUrl } from './ss-youtube';

const CACHE_DIR = '/tmp/pulse-audio-cache';
const MAX_CACHED_FILES = 60;
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 Version/26.0 Safari/605.1.15';

function makeUrl(host: string, route: string): string {
  return 'https://' + host + route;
}

export type CachedAudioFile = {
  filePath: string;
  mimeType: string;
  size: number;
  ext: 'm4a' | 'mp3';
  videoId?: string;
  ssUrl?: string;
  source?: 'youtube' | 'soundcloud' | 'freetouse' | 'internet_archive' | 'audius' | 'direct';
};

const inFlight = new Map<string, Promise<CachedAudioFile | null>>();

function clean(s: string): string {
  return s.toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

async function fetchYt(videoId: string) {
  try {
    const res = await fetch(makeUrl('youtube.com', '/youtubei/v1/player?prettyPrint=false'), {
      method: 'POST',
      cache: 'no-store',
      signal: AbortSignal.timeout(2500),
      headers: { 'Content-Type': 'application/json', 'User-Agent': UA },
      body: JSON.stringify({
        context: { client: { clientName: 'VISIONOS', clientVersion: '1.02', hl: 'ru', gl: 'RU' } },
        videoId,
        contentCheckOk: true,
        racyCheckOk: true,
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      playabilityStatus?: { status?: string };
      videoDetails?: { title?: string; author?: string; lengthSeconds?: string };
      streamingData?: { adaptiveFormats?: Array<{ itag?: number; url?: string; mimeType?: string; contentLength?: string }> };
    };
    if (data.playabilityStatus?.status && data.playabilityStatus.status !== 'OK') return null;
    const fmts = data.streamingData?.adaptiveFormats ?? [];
    const fmt = fmts.find((f) => f.itag === 140 && f.url) ?? fmts.find((f) => f.mimeType?.startsWith('audio/mp4') && f.url);
    if (!fmt?.url) return null;

    const clen = Number(fmt.contentLength) || 0;
    const aRes = await fetch(fmt.url, {
      cache: 'no-store',
      signal: AbortSignal.timeout(6000),
      headers: { 'User-Agent': UA, ...(clen > 0 ? { Range: `bytes=0-${clen - 1}` } : {}) },
    });
    if (!aRes.ok && aRes.status !== 206) return null;
    const buffer = Buffer.from(await aRes.arrayBuffer());
    if (buffer.length < 250_000) return null;

    return {
      buffer,
      rawTitle: data.videoDetails?.title,
      rawAuthor: data.videoDetails?.author,
      duration: Math.max(0, Math.round(Number(data.videoDetails?.lengthSeconds) || 0)),
      artworkUrl: makeUrl('ytimg.com', `/vi/${videoId}/hqdefault.jpg`),
    };
  } catch {
    return null;
  }
}

export async function extractFullTrackViaSsYoutube(urlOrVideoId: string) {
  const videoId = extractYoutubeVideoId(urlOrVideoId);
  if (!videoId) return null;
  const yt = await fetchYt(videoId);
  if (!yt) return null;
  const { artist, title } = parseYoutubeTrackMeta(yt.rawTitle, yt.rawAuthor);
  return {
    buffer: yt.buffer,
    videoId,
    ssUrl: toSsYoutubeUrl(videoId) ?? makeUrl('ssyoutube.com', `/watch?v=${videoId}`),
    artist,
    title,
    duration: yt.duration,
    artworkUrl: yt.artworkUrl,
  };
}
let scId = '';
let scExp = 0;

async function getScClientId(): Promise<string | null> {
  if (scId && Date.now() < scExp) return scId;
  try {
    const html = await (await fetch(makeUrl('soundcloud.com', ''), { signal: AbortSignal.timeout(3000) })).text();
    const scripts = Array.from(html.matchAll(/src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g)).map((m) => m.at(1) ?? '');
    for (const u of scripts.slice(-4)) {
      if (!u) continue;
      const js = await (await fetch(u, { signal: AbortSignal.timeout(3000) })).text();
      const m = js.match(/client_id\s*:\s*"([a-zA-Z0-9]{32})"/) ?? js.match(/client_id="([a-zA-Z0-9]{32})"/);
      const found = m?.at(1);
      if (found) {
        scId = found;
        scExp = Date.now() + 3600_000;
        return scId;
      }
    }
  } catch { /* ignore */ }
  return scId || null;
}

async function fetchScMp3(artist: string, title: string, duration = 0): Promise<Buffer | null> {
  const clientId = await getScClientId();
  if (!clientId) return null;
  const wTitle = clean(title);
  const mainArtist = artist.split(/,|&|\bfeat\.?\b/i).at(0) ?? artist;
  const wArtist = clean(mainArtist);
  try {
    const qs = new URLSearchParams({ q: `${artist} ${title}`, client_id: clientId, limit: '20' });
    const r = await fetch(makeUrl('soundcloud.com', `/search/tracks?${qs.toString()}`), { signal: AbortSignal.timeout(3500) });
    if (!r.ok) return null;
    const j = (await r.json()) as {
      collection?: Array<{
        title?: string;
        duration?: number;
        user?: { username?: string };
        media?: { transcodings?: Array<{ url?: string; format?: { protocol?: string; mime_type?: string } }> };
      }>;
    };
    for (const item of j.collection ?? []) {
      const durS = Math.round((item.duration ?? 0) / 1000);
      if (durS < 45 || (duration > 45 && Math.abs(durS - duration) > 45)) continue;
      if (isCoverOrBootleg({ title: item.title ?? '', artist: item.user?.username ?? '' })) continue;
      const hay = clean(`${item.title ?? ''} ${item.user?.username ?? ''}`);
      if (!hay.includes(wTitle) || (wArtist && !hay.includes(wArtist))) continue;

      const prog = item.media?.transcodings?.find(
        (t) => t.url && t.format?.protocol === 'progressive' && t.format?.mime_type?.includes('audio/mpeg')
      );
      if (!prog?.url) continue;
      const sep = prog.url.includes('?') ? '&' : '?';
      const infoRes = await fetch(`${prog.url}${sep}client_id=${encodeURIComponent(clientId)}`, { signal: AbortSignal.timeout(3000) });
      if (!infoRes.ok) continue;
      const info = (await infoRes.json()) as { url?: string };
      if (!info.url) continue;
      const mp3Res = await fetch(info.url, { signal: AbortSignal.timeout(6000) });
      if (!mp3Res.ok) continue;
      const buf = Buffer.from(await mp3Res.arrayBuffer());
      if (buf.length > 200_000) return buf;
    }
  } catch { /* ignore */ }
  return null;
}

async function fetchAudiusMp3(artist: string, title: string, duration = 0): Promise<Buffer | null> {
  const wTitle = clean(title);
  const mainArtist = artist.split(/,|&|\bfeat\.?\b/i).at(0) ?? artist;
  const wArtist = clean(mainArtist);
  for (const host of AUDIUS_HOSTS.slice(0, 3)) {
    try {
      const qs = new URLSearchParams({ query: `${artist} ${title}`, limit: '15' });
      const res = await fetch(`${host}/v1/tracks/search?${qs.toString()}`, { signal: AbortSignal.timeout(3000) });
      if (!res.ok) continue;
      const json = (await res.json()) as { data?: Array<{ id?: string; title?: string; duration?: number; user?: { name?: string } }> };
      const match = (json.data ?? []).find((t) => {
        if (!t.id || !t.title) return false;
        const tTitle = clean(t.title);
        const tArtist = clean(t.user?.name ?? '');
        const titleOk = tTitle.includes(wTitle) || wTitle.includes(tTitle);
        const artistOk = !wArtist || tArtist.includes(wArtist) || tTitle.includes(wArtist);
        return titleOk && artistOk && (!duration || !t.duration || Math.abs(t.duration - duration) <= 25);
      });
      if (!match?.id) continue;
      const sRes = await fetch(`${host}/v1/tracks/${encodeURIComponent(match.id)}/stream`, { signal: AbortSignal.timeout(6000) });
      if (!sRes.ok) continue;
      const buf = Buffer.from(await sRes.arrayBuffer());
      if (buf.length > 200_000) return buf;
    } catch { continue; }
  }
  return null;
}

export async function invalidateCachedAudio(trackId: string): Promise<void> {
  const safeId = trackId.replace(/[^\w-]/g, '_').slice(0, 80);
  if (!safeId) return;
  await Promise.all([
    unlink(path.join(CACHE_DIR, `${safeId}.m4a`)).catch(() => {}),
    unlink(path.join(CACHE_DIR, `${safeId}.mp3`)).catch(() => {}),
  ]);
}

export async function getOrBuildCachedFullAudio(params: {
  trackId: string;
  artist?: string;
  title?: string;
  duration?: number;
  isrc?: string;
}): Promise<CachedAudioFile | null> {
  const safeId = params.trackId.replace(/[^\w-]/g, '_').slice(0, 80);
  if (!safeId) return null;

  for (const ext of ['m4a', 'mp3'] as const) {
    const fp = path.join(CACHE_DIR, `${safeId}.${ext}`);
    const st = await stat(fp).catch(() => null);
    if (st && st.size > 50_000) {
      void utimes(fp, new Date(), new Date()).catch(() => {});
      return { filePath: fp, mimeType: ext === 'm4a' ? 'audio/mp4' : 'audio/mpeg', size: st.size, ext };
    }
  }

  const running = inFlight.get(safeId);
  if (running) return running;

  const job = (async (): Promise<CachedAudioFile | null> => {
    try {
      await mkdir(CACHE_DIR, { recursive: true });
      let artist = (params.artist ?? '').trim();
      let title = (params.title ?? '').trim();
      let duration = Math.max(0, Math.round(params.duration ?? 0));
      let isrc = params.isrc;
      let previewUrl = '';

      if (params.trackId.startsWith('dz_')) {
        const r = await fetch(makeUrl(')deezer.com', `/track/${encodeURIComponent(params.trackId.slice(3))}`), { signal: AbortSignal.timeout(3000) }).catch(() => null);
        if (r?.ok) {
          const dz = (await r.json()) as { title?: string; duration?: number; isrc?: string; preview?: string; artist?: { name?: string } };
          artist = dz.artist?.name ?? artist;
          title = dz.title ?? title;
          duration = Math.round(dz.duration ?? duration);
          isrc = dz.isrc ?? isrc;
          previewUrl = dz.preview ?? '';
        }
      } else if ((!artist || !title) && params.trackId.startsWith('it_')) {
        const r = await fetch(makeUrl(')apple.com', `/lookup?id=${encodeURIComponent(params.trackId.slice(3))}&country=ru`), { signal: AbortSignal.timeout(3000) }).catch(() => null);
        if (r?.ok) {
          const j = (await r.json()) as { results?: Array<{ artistName?: string; trackName?: string; trackTimeMillis?: number; previewUrl?: string }> };
          const it = j.results?.at(0);
          if (it) {
            artist = it.artistName ?? artist;
            title = it.trackName ?? title;
            duration = Math.round((it.trackTimeMillis ?? 0) / 1000) || duration;
            previewUrl = it.previewUrl ?? '';
          }
        }
      }

      if (!title) return null;

      const save = async (buf: Buffer, ext: 'm4a' | 'mp3', source: CachedAudioFile['source'], videoId?: string): Promise<CachedAudioFile> => {
        const finalPath = path.join(CACHE_DIR, `${safeId}.${ext}`);
        const tmpPath = `${finalPath}.${Date.now()}.tmp`;
        await writeFile(tmpPath, buf);
        await rename(tmpPath, finalPath);
        const files = (await readdir(CACHE_DIR).catch(() => [])).filter((n) => n.endsWith('.m4a') || n.endsWith('.mp3'));
        const firstOld = files.at(0);
        if (files.length > MAX_CACHED_FILES && firstOld) {
          void unlink(path.join(CACHE_DIR, firstOld)).catch(() => {});
        }
        return {
          filePath: finalPath,
          mimeType: ext === 'm4a' ? 'audio/mp4' : 'audio/mpeg',
          size: buf.length,
          ext,
          videoId,
          ssUrl: videoId ? (toSsYoutubeUrl(videoId) ?? undefined) : undefined,
          source,
        };
      };

      const resolved = await resolveOfficialFullTrack({ trackId: params.trackId, artist, title, duration, isrc });
      if (resolved.directAudioUrl && /^https?:\/\//i.test(resolved.directAudioUrl)) {
        const res = await fetch(resolved.directAudioUrl, { signal: AbortSignal.timeout(5000) }).catch(() => null);
        if (res?.ok) {
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length > 200_000) return save(buf, (res.headers.get('content-type') ?? '').includes('mp4') ? 'm4a' : 'mp3', 'direct');
        }
      }

      const candidates = resolved.youtubeCandidates.length > 0 ? resolved.youtubeCandidates.slice(0, 2) : resolved.youtubeId ? [resolved.youtubeId] : [];
      for (const vid of candidates) {
        if (!vid) continue;
        const yt = await fetchYt(vid);
        if (yt) return save(yt.buffer, 'm4a', 'youtube', vid);
      }

      if (artist && title) {
        const sc = await fetchScMp3(artist, title, duration);
        if (sc) return save(sc, 'mp3', 'soundcloud');
        const au = await fetchAudiusMp3(artist, title, duration);
        if (au) return save(au, 'mp3', 'audius');
      }

      const fbUrl = await resolveDirectFullAudioForStream({ trackId: params.trackId, artist, title, duration });
      if (fbUrl && /^https?:\/\//i.test(fbUrl)) {
        const res = await fetch(fbUrl, { signal: AbortSignal.timeout(5000) }).catch(() => null);
        if (res?.ok) {
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length > 200_000) return save(buf, (res.headers.get('content-type') ?? '').includes('mp4') ? 'm4a' : 'mp3', fbUrl.includes('archive.org') ? 'internet_archive' : 'audius');
        }
      }

      if (previewUrl) {
        const res = await fetch(previewUrl, { signal: AbortSignal.timeout(4000) }).catch(() => null);
if (res?.ok) {
const buf = Buffer.from(await res.arrayBuffer());
if (buf.length > 50_000) return save(buf, 'mp3', 'direct');
}
}
return null;
} finally {
inFlight.delete(safeId);
}
})();
inFlight.set(safeId, job);
return job;
}
