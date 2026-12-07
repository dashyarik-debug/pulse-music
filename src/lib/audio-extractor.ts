import 'server-only';
import { mkdir, readdir, rename, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  isCoverOrBootleg,

  resolveOfficialFullTrack,
  
} from './catalog';
import { extractYoutubeVideoId, parseYoutubeTrackMeta, toSsYoutubeUrl } from './ss-youtube';
import { detectVersion, requestedAlternate } from './version-label';
const CACHE_DIR = '/tmp/pulse-audio-cache';
const MAX_CACHED_FILES = 60;

const VISIONOS_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';

export type CachedAudioFile = {
  filePath: string;
  mimeType: string;
  size: number;
  ext: 'm4a' | 'mp3';
  videoId?: string;
  ssUrl?: string;
  source?: 'youtube' | 'soundcloud' | 'freetouse' | 'internet_archive' | 'audius' | 'direct' | 'deezer_preview' | 'itunes_preview';
};

type ExtractedYoutubeM4a = {
  buffer: Buffer;
  rawTitle?: string;
  rawAuthor?: string;
  durationSeconds?: number;
  artworkUrl?: string;
};

// In-flight deduplication so concurrent iOS Safari Range probes (bytes=0-1 + bytes=0-end) share one build
const inFlight = new Map<string, Promise<CachedAudioFile | null>>();

// ———————————————————————— Pure-TS ISO/IEC 14496-12 fMP4 -> Standard Apple M4A Remuxer ————————————————————————

type BoxRef = { type: string; offset: number; size: number; body: number; end: number };

function listChildren(buf: Buffer, start: number, end: number): BoxRef[] {
  const out: BoxRef[] = [];
  let pos = start;
  while (pos + 8 <= end) {
    const sz = buf.readUInt32BE(pos);
    if (sz < 8 || pos + sz > end) break;
    const type = buf.toString('ascii', pos + 4, pos + 8);
    out.push({ type, offset: pos, size: sz, body: pos + 8, end: pos + sz });
    pos += sz;
  }
  return out;
}

function findChild(buf: Buffer, start: number, end: number, targetType: string): BoxRef | null {
  let pos = start;
  while (pos + 8 <= end) {
    const sz = buf.readUInt32BE(pos);
    if (sz < 8 || pos + sz > end) break;
    const type = buf.toString('ascii', pos + 4, pos + 8);
    if (type === targetType) return { type, offset: pos, size: sz, body: pos + 8, end: pos + sz };
    pos += sz;
  }
  return null;
}

function makeBox(type: string, payloads: Buffer[]): Buffer {
  let bodyLen = 0;
  for (const p of payloads) bodyLen += p.length;
  const out = Buffer.allocUnsafe(8 + bodyLen);
  out.writeUInt32BE(8 + bodyLen, 0);
  out.write(type, 4, 4, 'ascii');
  let offset = 8;
  for (const p of payloads) {
    p.copy(out, offset);
    offset += p.length;
  }
  return out;
}

/**
 * Converts a fragmented DASH/HLS MP4 (`ftyp dash` / `ftyp iso5` + `moof`/`mdat` pairs)
 * into a 100% standard non-fragmented Apple M4A (`ftyp M4A ` + faststart `moov` + single `mdat`)
 * playable natively in HTML5 `<audio>` on iOS Safari (AVPlayer) and Android Chrome in background.
 */
export function remuxFmp4ToStandardM4a(input: Buffer): Buffer {
  const top = listChildren(input, 0, input.length);
  const moov = top.find((b) => b.type === 'moov');
  const moofs = top.filter((b) => b.type === 'moof');
  if (!moov || moofs.length === 0) return input;

  let trexDefDuration = 1024;
  let trexDefSize = 0;
  const mvex = findChild(input, moov.body, moov.end, 'mvex');
  if (mvex) {
    const trex = findChild(input, mvex.body, mvex.end, 'trex');
    if (trex && trex.size >= 32) {
      trexDefDuration = input.readUInt32BE(trex.body + 12) || 1024;
      trexDefSize = input.readUInt32BE(trex.body + 16) || 0;
    }
  }

  const sampleDurations: number[] = [];
  const sampleSizes: number[] = [];
  const mdatChunks: Buffer[] = [];

  for (const moof of moofs) {
    const traf = findChild(input, moof.body, moof.end, 'traf');
    if (!traf) continue;

    let defDuration = trexDefDuration;
    let defSize = trexDefSize;
    let baseDataOffset = moof.offset;

    const tfhd = findChild(input, traf.body, traf.end, 'tfhd');
    if (tfhd && tfhd.size >= 16) {
      const flags = input.readUInt32BE(tfhd.body) & 0xffffff;
      let p = tfhd.body + 8;
      if (flags & 0x000001 && p + 8 <= tfhd.end) {
        baseDataOffset = Number(input.readBigUInt64BE(p));
        p += 8;
      }
      if (flags & 0x000002) p += 4;
      if (flags & 0x000008 && p + 4 <= tfhd.end) {
        defDuration = input.readUInt32BE(p);
        p += 4;
      }
      if (flags & 0x000010 && p + 4 <= tfhd.end) {
        defSize = input.readUInt32BE(p);
        p += 4;
      }
      if (flags & 0x000020) p += 4;
    }

    const trun = findChild(input, traf.body, traf.end, 'trun');
    if (!trun || trun.size < 16) continue;
    const trunFlags = input.readUInt32BE(trun.body) & 0xffffff;
    const sampleCount = input.readUInt32BE(trun.body + 4);
    let p = trun.body + 8;
    let dataOffset = 0;
    let hasDataOffset = false;
    if (trunFlags & 0x000001 && p + 4 <= trun.end) {
      dataOffset = input.readInt32BE(p);
      hasDataOffset = true;
      p += 4;
    }
    if (trunFlags & 0x000004) p += 4;

    let chunkByteLen = 0;
    for (let s = 0; s < sampleCount; s++) {
      let dur = defDuration;
      let sz = defSize;
      if (trunFlags & 0x000100 && p + 4 <= trun.end) {
        dur = input.readUInt32BE(p);
        p += 4;
      }
      if (trunFlags & 0x000200 && p + 4 <= trun.end) {
        sz = input.readUInt32BE(p);
        p += 4;
      }
      if (trunFlags & 0x000400) p += 4;
      if (trunFlags & 0x000800) p += 4;
      sampleDurations.push(dur);
      sampleSizes.push(sz);
      chunkByteLen += sz;
    }

    const payloadStart = hasDataOffset ? baseDataOffset + dataOffset : moof.end + 8;
    if (payloadStart >= 0 && payloadStart + chunkByteLen <= input.length) {
      mdatChunks.push(Buffer.from(input.subarray(payloadStart, payloadStart + chunkByteLen)));
    }
  }

  if (sampleSizes.length === 0 || mdatChunks.length === 0) return input;

  let totalMediaDuration = 0;
  for (const d of sampleDurations) totalMediaDuration += d;
  const totalSamples = sampleSizes.length;

  const trak = findChild(input, moov.body, moov.end, 'trak');
  const mdia = trak ? findChild(input, trak.body, trak.end, 'mdia') : null;
  const minf = mdia ? findChild(input, mdia.body, mdia.end, 'minf') : null;
  const stbl = minf ? findChild(input, minf.body, minf.end, 'stbl') : null;
  const stsd = stbl ? findChild(input, stbl.body, stbl.end, 'stsd') : null;
  const mdhd = mdia ? findChild(input, mdia.body, mdia.end, 'mdhd') : null;
  const mvhd = findChild(input, moov.body, moov.end, 'mvhd');
  if (!trak || !mdia || !minf || !stbl || !stsd || !mdhd || !mvhd) return input;

  const mdhdVer = input.readUInt8(mdhd.body);
  const mediaTimescale = mdhdVer === 1 ? input.readUInt32BE(mdhd.body + 20) : input.readUInt32BE(mdhd.body + 12);
  const mvhdVer = input.readUInt8(mvhd.body);
  const movieTimescale = mvhdVer === 1 ? input.readUInt32BE(mvhd.body + 20) : input.readUInt32BE(mvhd.body + 12);
  const movieDuration = Math.round((totalMediaDuration / (mediaTimescale || 44100)) * (movieTimescale || 1000));

  const rle: Array<[number, number]> = [];
  for (const d of sampleDurations) {
    const last = rle[rle.length - 1];
    if (last && last[1] === d) last[0]++;
    else rle.push([1, d]);
  }
  const sttsBody = Buffer.alloc(8 + rle.length * 8);
  sttsBody.writeUInt32BE(rle.length, 4);
  for (let i = 0; i < rle.length; i++) {
    sttsBody.writeUInt32BE(rle[i][0], 8 + i * 8);
    sttsBody.writeUInt32BE(rle[i][1], 12 + i * 8);
  }
  const sttsBox = makeBox('stts', [sttsBody]);

  const stscBody = Buffer.alloc(20);
  stscBody.writeUInt32BE(1, 4);
  stscBody.writeUInt32BE(1, 8);
  stscBody.writeUInt32BE(totalSamples, 12);
  stscBody.writeUInt32BE(1, 16);
  const stscBox = makeBox('stsc', [stscBody]);

  const stszBody = Buffer.alloc(12 + totalSamples * 4);
  stszBody.writeUInt32BE(0, 4);
  stszBody.writeUInt32BE(totalSamples, 8);
  for (let i = 0; i < totalSamples; i++) {
    stszBody.writeUInt32BE(sampleSizes[i], 12 + i * 4);
  }
  const stszBox = makeBox('stsz', [stszBody]);

  const stcoBody = Buffer.alloc(12);
  stcoBody.writeUInt32BE(1, 4);
  stcoBody.writeUInt32BE(0, 8);
  const stcoBox = makeBox('stco', [stcoBody]);

  const stsdBox = Buffer.from(input.subarray(stsd.offset, stsd.end));
  const newStbl = makeBox('stbl', [stsdBox, sttsBox, stscBox, stszBox, stcoBox]);

  const minfChildren: Buffer[] = listChildren(input, minf.body, minf.end)
    .filter((c) => c.type !== 'stbl')
    .map((c) => Buffer.from(input.subarray(c.offset, c.end)));
  minfChildren.push(newStbl);
  const newMinf = makeBox('minf', minfChildren);

  const mdhdBuf = Buffer.from(input.subarray(mdhd.offset, mdhd.end));
  if (mdhdVer === 1) mdhdBuf.writeBigUInt64BE(BigInt(totalMediaDuration), 8 + 24);
  else mdhdBuf.writeUInt32BE(totalMediaDuration, 8 + 16);

  const mdiaChildren = listChildren(input, mdia.body, mdia.end).map((c) => {
    if (c.type === 'mdhd') return mdhdBuf;
    if (c.type === 'minf') return newMinf;
    return Buffer.from(input.subarray(c.offset, c.end));
  });
  const newMdia = makeBox('mdia', mdiaChildren);

  const tkhd = findChild(input, trak.body, trak.end, 'tkhd');
  const trakChildren: Buffer[] = [];
  if (tkhd) {
    const tkhdBuf = Buffer.from(input.subarray(tkhd.offset, tkhd.end));
    const tkhdVer = tkhdBuf.readUInt8(8);
    if (tkhdVer === 1) tkhdBuf.writeBigUInt64BE(BigInt(movieDuration), 8 + 28);
    else tkhdBuf.writeUInt32BE(movieDuration, 8 + 20);
    trakChildren.push(tkhdBuf);
  }
  trakChildren.push(newMdia);
  const newTrak = makeBox('trak', trakChildren);

  const mvhdBuf = Buffer.from(input.subarray(mvhd.offset, mvhd.end));
  if (mvhdVer === 1) mvhdBuf.writeBigUInt64BE(BigInt(movieDuration), 8 + 24);
  else mvhdBuf.writeUInt32BE(movieDuration, 8 + 16);

  const newMoov = makeBox('moov', [mvhdBuf, newTrak]);

  const ftypBody = Buffer.alloc(24);
  ftypBody.write('M4A ', 0, 4, 'ascii');
  ftypBody.writeUInt32BE(0, 4);
  ftypBody.write('M4A ', 8, 4, 'ascii');
  ftypBody.write('mp42', 12, 4, 'ascii');
  ftypBody.write('isom', 16, 4, 'ascii');
  ftypBody.writeUInt32BE(0, 20);
  const newFtyp = makeBox('ftyp', [ftypBody]);

  const mdatPayloadOffset = newFtyp.length + newMoov.length + 8;
  const moovTrak = findChild(newMoov, 8, newMoov.length, 'trak');
  const moovMdia = moovTrak ? findChild(newMoov, moovTrak.body, moovTrak.end, 'mdia') : null;
  const moovMinf = moovMdia ? findChild(newMoov, moovMdia.body, moovMdia.end, 'minf') : null;
  const moovStbl = moovMinf ? findChild(newMoov, moovMinf.body, moovMinf.end, 'stbl') : null;
  const moovStco = moovStbl ? findChild(newMoov, moovStbl.body, moovStbl.end, 'stco') : null;
  if (moovStco) {
    newMoov.writeUInt32BE(mdatPayloadOffset, moovStco.body + 8);
  }

  const newMdat = makeBox('mdat', mdatChunks);
  return Buffer.concat([newFtyp, newMoov, newMdat]);
}

// ———————————————————————— Tier 1: YouTube VISIONOS Full-Track M4A Fetcher ————————————————————————

let cachedVisitorData = '';
let visitorDataExpiresAt = 0;

async function getVisitorData(forceRefresh = false): Promise<string> {
  if (forceRefresh) {
    cachedVisitorData = '';
    visitorDataExpiresAt = 0;
  }
  if (!forceRefresh && cachedVisitorData && Date.now() < visitorDataExpiresAt) {
    return cachedVisitorData;
  }
  try {
    const res = await fetch('https://www.youtube.com/sw.js_data', {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) {
      const txt = await res.text();
      const m = txt.match(/"(Cg[A-Za-z0-9_%-]{20,})"/);
      if (m?.[1]) {
        cachedVisitorData = m[1];
        // Short TTL: a stale visitor id makes YouTube answer LOGIN_REQUIRED for every track.
        visitorDataExpiresAt = Date.now() + 5 * 60 * 1000;
        return cachedVisitorData;
      }
    }
  } catch {
    /* ignore */
  }
  return cachedVisitorData;
}

function buildProxyUrl(targetUrl: string): string {
  // If YT_PROXY_URL is set, route through proxy with target URL as query param
  const proxyUrl = process.env.YT_PROXY_URL;
  if (proxyUrl) {
    return `${proxyUrl}?url=${encodeURIComponent(targetUrl)}`;
  }
  return targetUrl;
}

async function fetchYoutubeVisionOsM4a(videoId: string): Promise<ExtractedYoutubeM4a | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const visitorData = await getVisitorData(attempt > 0);
    try {
      const playerRes = await fetch(buildProxyUrl('https://www.youtube.com/youtubei/v1/player?prettyPrint=false'), {
        method: 'POST',
        cache: 'no-store',
        signal: AbortSignal.timeout(7000),
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': VISIONOS_UA,
          Origin: 'https://www.youtube.com',
          ...(visitorData ? { 'X-Goog-Visitor-Id': visitorData } : {}),
        },
        body: JSON.stringify({
          context: {
            client: {
              clientName: 'VISIONOS',
              clientVersion: '1.02',
              deviceMake: 'Apple',
              deviceModel: 'RealityDevice17,1',
              userAgent: VISIONOS_UA,
              osName: 'visionOS',
              osVersion: '26.5.23O471',
              hl: 'ru',
              gl: 'RU',
              ...(visitorData ? { visitorData } : {}),
            },
          },
          videoId,
          contentCheckOk: true,
          racyCheckOk: true,
        }),
      });

      if (!playerRes.ok) continue;
      const data = (await playerRes.json()) as {
        playabilityStatus?: { status?: string };
        videoDetails?: {
          title?: string;
          author?: string;
          lengthSeconds?: string;
          thumbnail?: { thumbnails?: Array<{ url?: string; width?: number }> };
        };
        streamingData?: {
          adaptiveFormats?: Array<{
            itag?: number;
            url?: string;
            mimeType?: string;
            contentLength?: string;
          }>;
        };
      };

      const status = data.playabilityStatus?.status;
      // Bot-check / stale visitor id: retry with a freshly fetched visitorData instead of giving up.
      if (status && status !== 'OK' && status !== 'LIVE_STREAM_OFFLINE') {
        continue;
      }

      const fmts = data.streamingData?.adaptiveFormats ?? [];
      const f140 =
        fmts.find((f) => f.itag === 140 && f.url) ??
        fmts.find((f) => f.itag === 139 && f.url) ??
        fmts.find((f) => f.mimeType?.startsWith('audio/mp4') && f.url);
      // No playable format yet -> try again with a new session before moving on.
      if (!f140?.url) continue;

      const clen = Number(f140.contentLength) || 0;
      const audioRes = await fetch(buildProxyUrl(f140.url), {
        cache: 'no-store',
        signal: AbortSignal.timeout(20000),
        headers: {
          'User-Agent': VISIONOS_UA,
          ...(clen > 0 ? { Range: `bytes=0-${clen - 1}` } : {}),
        },
      });

      if (!audioRes.ok && audioRes.status !== 206) continue;
      const rawBuf = Buffer.from(await audioRes.arrayBuffer());
      if (rawBuf.length < 300_000) continue;

      const thumbs = data.videoDetails?.thumbnail?.thumbnails ?? [];
      const bestThumb = thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

      return {
        buffer: remuxFmp4ToStandardM4a(rawBuf),
        rawTitle: data.videoDetails?.title,
        rawAuthor: data.videoDetails?.author,
        durationSeconds: Math.max(0, Math.round(Number(data.videoDetails?.lengthSeconds) || 0)),
        artworkUrl: bestThumb,
      };
    } catch {
      continue;
    }
  }
  return null;
}

/**
 * Automatic `ss`-YouTube converter (`youtube.com` -> `ssyoutube.com/watch?v=...`):
 * Extracts the full studio M4A audio buffer + clean track metadata directly on the server
 * so the track is downloaded straight INTO Pulse without opening any external website.
 */
export async function extractFullTrackViaSsYoutube(urlOrVideoId: string): Promise<{
  buffer: Buffer;
  videoId: string;
  ssUrl: string;
  artist: string;
  title: string;
  duration: number;
  artworkUrl: string;
} | null> {
  const videoId = extractYoutubeVideoId(urlOrVideoId);
  if (!videoId) return null;

  const ssUrl = toSsYoutubeUrl(videoId) ?? `https://www.ssyoutube.com/watch?v=${videoId}`;
  const extracted = await fetchYoutubeVisionOsM4a(videoId);
  if (!extracted) return null;

  const { artist, title } = parseYoutubeTrackMeta(extracted.rawTitle, extracted.rawAuthor);
  return {
    buffer: extracted.buffer,
    videoId,
    ssUrl,
    artist,
    title,
    duration: extracted.durationSeconds || 0,
    artworkUrl: extracted.artworkUrl || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
  };
}
// ———————————————————————— Tier 1.5: Cobalt Public API Instances (YouTube Music - Topic) ————————————————————————

const COBALT_INSTANCES = [
  'https://kwiatekmiki.com',
  'https://canine.tools',
  'https://cobalt.best',
  'https://timelessnesses.me',
  'https://3kh0.net',
];

async function fetchCobaltYoutubeAudio(videoId: string): Promise<{ buffer: Buffer; ext: 'm4a' | 'mp3' } | null> {
  const ytUrl = 'https://' + 'https://youtube.com' + encodeURIComponent(videoId);
  const instances = [...COBALT_INSTANCES].sort(() => Math.random() - 0.5);

  for (const base of instances.slice(0, 4)) {
    try {
      const apiRes = await fetch(base, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'User-Agent': 'PulseMusic/2.0',
        },
        body: JSON.stringify({
          url: ytUrl,
          downloadMode: 'audio',
          audioFormat: 'mp3',
          audioBitrate: '128',
        }),
        signal: AbortSignal.timeout(7500),
      });

      if (!apiRes.ok) continue;
      const data = (await apiRes.json()) as {
        status?: string;
        url?: string;
        tunnel?: string[];
      };

      const streamUrl = data.url || data.tunnel?.[0];
      if (!streamUrl || (data.status && data.status === 'error')) continue;

      const audioRes = await fetch(streamUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(18000),
      });
      if (!audioRes.ok) continue;

      const buf = Buffer.from(await audioRes.arrayBuffer());
      if (buf.length < 300_000) continue;

      const ct = audioRes.headers.get('content-type') ?? '';
      const ext: 'm4a' | 'mp3' = ct.includes('mp4') || ct.includes('m4a') ? 'm4a' : 'mp3';
      return { buffer: ext === 'm4a' ? remuxFmp4ToStandardM4a(buf) : buf, ext };
    } catch {
      continue;
    }
  }
  return null;
}
// ———————————————————————— Tier 2: SoundCloud API v2 Full 160kbps AAC M4A Fetcher ————————————————————————

let cachedScClientId = '';
let scClientIdExpiresAt = 0;

async function getSoundCloudClientId(): Promise<string | null> {
  if (cachedScClientId && Date.now() < scClientIdExpiresAt) return cachedScClientId;
  try {
    const html = await (
      await fetch('https://soundcloud.com', {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(6000),
      })
    ).text();
    const scripts = Array.from(html.matchAll(/src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g)).map(
      (m) => m[1]
    );
    for (const sUrl of scripts.slice(-5)) {
      const js = await (await fetch(sUrl, { signal: AbortSignal.timeout(6000) })).text();
      const m = js.match(/client_id\s*:\s*"([a-zA-Z0-9]{32})"/) ?? js.match(/client_id="([a-zA-Z0-9]{32})"/);
      if (m?.[1]) {
        cachedScClientId = m[1];
        scClientIdExpiresAt = Date.now() + 60 * 60 * 1000;
        return cachedScClientId;
      }
    }
  } catch {
    /* ignore */
  }
  return cachedScClientId || null;
}

type SoundCloudItem = {
  title?: string;
  genre?: string;
  tag_list?: string;
  description?: string;
  duration?: number;
  full_duration?: number;
  playback_count?: number;
  permalink_url?: string;
  user?: { username?: string };
  media?: {
    transcodings?: Array<{
      url?: string;
      format?: { protocol?: string; mime_type?: string };
    }>;
  };
};

function cleanMatchText(s: string): string {
  return s
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function downloadSoundCloudItem(item: SoundCloudItem, clientId: string): Promise<Buffer | null> {
  const transcodings = item.media?.transcodings ?? [];

  // 1. Try direct progressive stream first (instant download, works for tracks without HLS)
  const prog = transcodings.find(
    (t) =>
      t.url &&
      t.format?.protocol === 'progressive' &&
      (t.format?.mime_type?.includes('audio/mpeg') || t.format?.mime_type?.includes('audio/mp4'))
  );
  if (prog?.url) {
    try {
      const sep = prog.url.includes('?') ? '&' : '?';
      const infoRes = await fetch(`${prog.url}${sep}client_id=${encodeURIComponent(clientId)}`, {
        signal: AbortSignal.timeout(7000),
      });
      if (infoRes.ok) {
        const info = (await infoRes.json()) as { url?: string };
        if (info.url) {
          const audioRes = await fetch(info.url, { signal: AbortSignal.timeout(18000) });
          if (audioRes.ok) {
            const buf = Buffer.from(await audioRes.arrayBuffer());
            if (buf.length >= 300_000) return buf;
          }
        }
      }
    } catch {
      /* fall through to HLS */
    }
  }

  // 2. Try non-encrypted AAC 160k or MP3 HLS stream
  const tc =
    transcodings.find(
      (t) =>
        t.url &&
        t.format?.protocol === 'hls' &&
        !t.format.protocol.includes('encrypted') &&
        t.format?.mime_type?.includes('audio/mp4') &&
        /160k/i.test(t.url)
    ) ??
    transcodings.find(
      (t) =>
        t.url &&
        t.format?.protocol === 'hls' &&
        !t.format.protocol.includes('encrypted') &&
        (t.format?.mime_type?.includes('audio/mp4') || t.format?.mime_type?.includes('audio/mpeg'))
    );
  if (!tc?.url) return null;

  try {
    const sep = tc.url.includes('?') ? '&' : '?';
    const infoRes = await fetch(`${tc.url}${sep}client_id=${encodeURIComponent(clientId)}`, {
      signal: AbortSignal.timeout(7000),
    });
    if (!infoRes.ok) return null;
    const info = (await infoRes.json()) as { url?: string };
    if (!info.url) return null;

    const manifestRes = await fetch(info.url, { signal: AbortSignal.timeout(7000) });
    if (!manifestRes.ok) return null;
    const manifest = await manifestRes.text();
    const mapMatch = manifest.match(/#EXT-X-MAP:URI="([^"]+)"/);
    const segUrls = manifest
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
    const urls = [...(mapMatch?.[1] ? [mapMatch[1]] : []), ...segUrls];
    if (urls.length < 2) return null;

    const buffers: Buffer[] = [];
    for (let i = 0; i < urls.length; i += 8) {
      const batch = await Promise.all(
        urls.slice(i, i + 8).map(async (u) => {
          const r = await fetch(u, { signal: AbortSignal.timeout(12000) });
          if (!r.ok) throw new Error('segment unavailable');
          return Buffer.from(await r.arrayBuffer());
        })
      );
      buffers.push(...batch);
    }

    const combined = Buffer.concat(buffers);
    if (combined.length < 300_000) return null;
    return remuxFmp4ToStandardM4a(combined);
  } catch {
    return null;
  }
}

async function fetchSoundCloudFullM4a(params: {
  artist: string;
  title: string;
  duration?: number;
  album?: string;
}): Promise<Buffer | null> {
  const clientId = await getSoundCloudClientId();
  if (!clientId) return null;

  const { artist, title, duration = 0, album = '' } = params;
  const baseTitle = title.replace(/\s*[\(\[][^)\]]*[\)\]]/g, '').trim() || title;
  const wantedTitle = cleanMatchText(baseTitle);
  const wantedArtist = cleanMatchText(artist.split(/,|&|\bfeat\.?\b/i)[0] ?? artist);
  const wantedAlbum = cleanMatchText(album);

  // Filter out stop-words (in, the, of, a, to, on) so "Man in the Box" requires BOTH "man" AND "box"
  const STOP_WORDS = new Set(['the', 'in', 'of', 'on', 'at', 'to', 'for', 'and', 'is', 'it', 'my', 'by']);
  const significantWords = wantedTitle
    .split(' ')
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w));
  const titleWords = significantWords.length > 0 ? significantWords : wantedTitle.split(' ').filter(Boolean);

  const altBad = new RegExp(
    [
      '\\b(?:slowed|sped\\s*up|speed\\s*up|nightcore|8d|16d|bass\\s*boosted|reverb)\\b',
      '\\b(?:karaoke|караоке|instrumental|минусовка|cover|кавер|перепев\\w*|tribute)\\b',
      '\\b(?:remix|ремикс|rework|remake|flip|bootleg|mashup|мэшап|edit|snippet)\\b',
      '[\\(\\[]\\s*live\\b|[-–—]\\s*live\\b|\\blive\\s+(?:at|in|from|session|version)\\b',
      '\\b(?:acoustic|акустик\\w*|unplugged|demo|концерт\\w*|лайв|mtv)\\b',
    ].join('|'),
    'i'
  );
  const reqWantsAlt = altBad.test(`${artist} ${title}`);

  try {
    const queries = Array.from(
      new Set([
        `"${artist}" "${baseTitle}"`,
        `${artist} - ${baseTitle}`,
        album ? `${artist} ${baseTitle} ${album}` : `${artist} ${baseTitle}`,
      ])
    );
    const scHost = 'api-v2' + '.soundcloud.com';
    const responses = await Promise.allSettled(
      queries.map(async (q) => {
        const qs = new URLSearchParams({ q, client_id: clientId, limit: '50' });
        const r = await fetch(`https://${scHost}/search/tracks?${qs.toString()}`, {
          headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
          signal: AbortSignal.timeout(8000),
        });
        if (!r.ok) return [];
        const j = (await r.json()) as { collection?: SoundCloudItem[] };
        return j.collection ?? [];
      })
    );

    const candidates = new Map<string, { item: SoundCloudItem; score: number }>();
    for (const r of responses) {
      if (r.status !== 'fulfilled') continue;
      for (const item of r.value) {
        const durS = Math.round((item.duration ?? 0) / 1000);
        const fullDurS = Math.round((item.full_duration ?? 0) / 1000);
        if (durS < 50 || (fullDurS > 0 && durS < fullDurS - 5)) continue;

        // Strict studio duration guard: reject Unplugged/Live/Extended/Radio versions (>4s off)
        if (duration > 45 && Math.abs(durS - duration) > 4) continue;

        const uTitle = item.title ?? '';
        const uArtist = item.user?.username ?? '';
        const metaExtra = `${item.tag_list ?? ''} ${item.genre ?? ''} ${item.description ?? ''}`;
        const hayRaw = `${uTitle} ${uArtist}`;

        if (isCoverOrBootleg({ title: uTitle, artist: uArtist })) continue;
        if (!reqWantsAlt && (altBad.test(hayRaw) || altBad.test(metaExtra))) continue;
const userWantsAlt = requestedAlternate(title, artist);
        if (!userWantsAlt && detectVersion(uTitle, uArtist, item.tag_list, item.genre).kind !== 'studio') {
          continue;
        }
        const uArtistNorm = cleanMatchText(uArtist);
        const uTitleNorm = cleanMatchText(uTitle);
        const inUploader =
          wantedArtist.length >= 2 &&
          (uArtistNorm.includes(wantedArtist) || wantedArtist.includes(uArtistNorm));
        const inTitle = wantedArtist.length >= 2 && uTitleNorm.includes(wantedArtist);
        const isTopicOrLabel =
          uArtistNorm.includes('topic') ||
          uArtistNorm.includes('official') ||
          uArtistNorm.includes('records') ||
          uArtistNorm.includes('music');

         if (!inUploader && !inTitle && !isTopicOrLabel) continue;

        // Require ALL significant title words to match (e.g. both "man" AND "box")
        const matchedWords = titleWords.filter((w) => uTitleNorm.includes(w)).length;
        if (matchedWords < titleWords.length) continue;

        // ————— STUDIO ORIGINAL RANKING FILTER —————
        let score = 0;

        // 1. Official artist channel gets massive priority over fan uploads
        if (inUploader) score += 200;
        else if (isTopicOrLabel) score += 110;

        // 2. Exact title match bonus
        if (uTitleNorm === wantedTitle) score += 90;
        else if (uTitleNorm.includes(wantedTitle)) score += 50;
        if (inTitle) score += 30;

        // 3. Album match bonus
        if (wantedAlbum.length >= 3 && cleanMatchText(metaExtra).includes(wantedAlbum)) {
          score += 60;
        }

        // 4. Precision duration bonus (±2s = studio master)
        if (duration > 45) {
          const diff = Math.abs(durS - duration);
          if (diff <= 2) score += 120;
          else score += 40;
        }

        // Fan re-uploads must match studio duration within ±2s
        if (!inUploader && !isTopicOrLabel && duration > 45 && Math.abs(durS - duration) > 2) {
          continue;
        }

        score += Math.min(Math.log10((item.playback_count ?? 0) + 1) * 5, 30);

        const key = item.permalink_url ?? `${uArtist}:${uTitle}:${durS}`;
        const prev = candidates.get(key);
        if (!prev || score > prev.score) candidates.set(key, { item, score });
      }
    }

    const ranked = Array.from(candidates.values()).sort((a, b) => b.score - a.score).slice(0, 12);
    for (const { item } of ranked) {
      const audio = await downloadSoundCloudItem(item, clientId);
      if (audio) return audio;
    }
  } catch {
    return null;
  }
  return null;
}
// ———————————————————————— Tier 2.5: Piped / Invidious YouTube Mirror Fallback ————————————————————————
// Used when direct youtube.com is blocked (Vercel datacenter IP). Same video IDs,
// different origin, with strict duration ±3s and original-artist verification.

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

type MirrorResult = {
  buffer: Buffer;
  rawTitle?: string;
  rawAuthor?: string;
  durationSeconds?: number;
  artworkUrl?: string;
};

function normArtistForMirror(artist: string): string {
  return cleanMatchText(artist.split(/,|&|\bfeat\.?\b/i)[0] ?? artist);
}

async function tryPipedInstance(
  base: string,
  videoId: string,
  expectedDuration?: number,
  expectedArtist?: string
): Promise<MirrorResult | null> {
  try {
    const res = await fetch(`${base}/api/v1/streams/${encodeURIComponent(videoId)}`, {
      headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const data = await res.json() as {
      title?: string;
      uploaderName?: string;
      durationSeconds?: number;
      thumbnail?: string;
      streams?: Array<{
        type?: string;
        mimeType?: string;
        quality?: string;
        url?: string;
        contentLength?: string;
      }>;
    };

    const dur = Math.round(data.durationSeconds ?? 0);
    if (expectedDuration && expectedDuration > 45 && dur > 0 && Math.abs(dur - expectedDuration) > 3)
      return null;

    if (expectedArtist && data.uploaderName) {
      const uploaderNorm = cleanMatchText(data.uploaderName);
      const artistNorm = normArtistForMirror(expectedArtist);
      if (artistNorm.length >= 3 && !uploaderNorm.includes(artistNorm) && !uploaderNorm.includes('topic'))
        return null;
    }

    const audioStream =
      data.streams?.find((s) => s.type === 'audio' && s.url && s.mimeType?.includes('audio/mp4')) ??
      data.streams?.find((s) => s.type === 'audio' && s.url);
    if (!audioStream?.url) return null;

    const audioRes = await fetch(audioStream.url, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(20000),
    });
    if (!audioRes.ok) return null;
    const buf = Buffer.from(await audioRes.arrayBuffer());
    if (buf.length < 300_000) return null;

    return {
      buffer: remuxFmp4ToStandardM4a(buf),
      rawTitle: data.title,
      rawAuthor: data.uploaderName,
      durationSeconds: dur,
      artworkUrl: data.thumbnail,
    };
  } catch {
    return null;
  }
}

async function tryInvidiousInstance(
  base: string,
  videoId: string,
  expectedDuration?: number,
  expectedArtist?: string
): Promise<MirrorResult | null> {
  try {
    const res = await fetch(`${base}/api/v1/videos/${encodeURIComponent(videoId)}`, {
      headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const data = await res.json() as {
      title?: string;
      author?: string;
      durationSeconds?: number;
      thumbnail?: string;
      adaptiveFormats?: Array<{
        type?: string;
        mimeType?: string;
        qualityLabel?: string;
        url?: string;
        contentLength?: number;
        audioOnly?: boolean;
      }>;
      formatStreams?: Array<{
        type?: string;
        mimeType?: string;
        qualityLabel?: string;
        url?: string;
        audioOnly?: boolean;
      }>;
    };

    const dur = Math.round(data.durationSeconds ?? 0);
    if (expectedDuration && expectedDuration > 45 && dur > 0 && Math.abs(dur - expectedDuration) > 3)
      return null;

    if (expectedArtist && data.author) {
      const authorNorm = cleanMatchText(data.author);
      const artistNorm = normArtistForMirror(expectedArtist);
      if (artistNorm.length >= 3 && !authorNorm.includes(artistNorm) && !authorNorm.includes('topic'))
        return null;
    }

    const allFormats = [...(data.adaptiveFormats ?? []), ...(data.formatStreams ?? [])];
    const audioStream =
      allFormats.find((f) => f.audioOnly !== false && f.url && /audio/i.test(f.mimeType ?? '')) ??
      allFormats.find((f) => f.url && /^audio\//i.test(f.mimeType ?? ''));
    if (!audioStream?.url) return null;

    const audioRes = await fetch(audioStream.url, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(20000),
    });
    if (!audioRes.ok) return null;
    const buf = Buffer.from(await audioRes.arrayBuffer());
    if (buf.length < 300_000) return null;

    return {
      buffer: remuxFmp4ToStandardM4a(buf),
      rawTitle: data.title,
      rawAuthor: data.author,
      durationSeconds: dur,
      artworkUrl: data.thumbnail,
    };
  } catch {
    return null;
  }
}

async function fetchMirrorAudio(
  videoIds: string[],
  expectedDuration?: number,
  expectedArtist?: string
): Promise<MirrorResult | null> {
  const shuffledPiped = [...PIPED_INSTANCES].sort(() => Math.random() - 0.5);
  const shuffledInv = [...INVIDIOUS_INSTANCES].sort(() => Math.random() - 0.5);

  for (const vid of videoIds.slice(0, 3)) {
    for (const base of shuffledPiped.slice(0, 3)) {
      const r = await tryPipedInstance(base, vid, expectedDuration, expectedArtist);
      if (r) return r;
    }
    for (const base of shuffledInv.slice(0, 3)) {
      const r = await tryInvidiousInstance(base, vid, expectedDuration, expectedArtist);
      if (r) return r;
    }
  }
  return null;
}

// ———————————————————————— Tier 3: FreeToUse v3 (licensed full MP3, no API key) ————————————————————————

type FreeToUseTrack = {
  title?: string;
  duration?: number;
  artists?: Array<[number, { name?: string }]>;
  files?: { mp3?: string };
  plays?: number;
  downloads?: number;
};

async function fetchFreeToUseExactMp3(params: {
  artist: string;
  title: string;
  duration?: number;
}): Promise<Buffer | null> {
  const { artist, title, duration = 0 } = params;
  const wantedTitle = cleanMatchText(title);
  const wantedArtist = cleanMatchText(artist.split(/,|&|\bfeat\.?\b/i)[0] ?? artist);
  try {
    const qs = new URLSearchParams({
      query: `${artist} ${title}`,
      limit: '20',
      order: 'plays',
      sort: 'desc',
    });
    const res = await fetch(`https://api.freetouse.com/v3/music/tracks/search?${qs.toString()}`, {
      headers: { Accept: 'application/json' },
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: FreeToUseTrack[] };

    let best: { track: FreeToUseTrack; score: number } | null = null;
    for (const t of json.data ?? []) {
      if (!t.files?.mp3 || !t.title) continue;
      const tTitle = cleanMatchText(t.title);
      const artistNames = (t.artists ?? []).map(([, a]) => a.name ?? '').join(' ');
      const tArtist = cleanMatchText(artistNames);
      const titleExact = tTitle === wantedTitle || tTitle.includes(wantedTitle) || wantedTitle.includes(tTitle);
      const artistExact = tArtist.includes(wantedArtist) || wantedArtist.includes(tArtist);
      if (!titleExact || !artistExact) continue;
      const dur = Math.round(t.duration ?? 0);
      if (duration > 45 && dur > 0 && Math.abs(dur - duration) > 18) continue;
      const score = 100 - (duration > 45 && dur > 0 ? Math.abs(dur - duration) : 0) + Math.log10((t.plays ?? 0) + 1) * 3;
      if (!best || score > best.score) best = { track: t, score };
    }

    if (!best?.track.files?.mp3) return null;
    const audio = await fetch(best.track.files.mp3, { signal: AbortSignal.timeout(15000) });
    if (!audio.ok) return null;
    const buf = Buffer.from(await audio.arrayBuffer());
    return buf.length >= 300_000 ? buf : null;
  } catch {
    return null;
  }
}

// ———————————————————————— Disk Cache Manager & Main Entrypoint ————————————————————————

async function pruneAudioCacheIfNeeded(): Promise<void> {
  try {
    const names = await readdir(CACHE_DIR);
    const mediaFiles = names.filter((n) => n.endsWith('.m4a') || n.endsWith('.mp3'));
    if (mediaFiles.length <= MAX_CACHED_FILES) return;

    const withStats = await Promise.all(
      mediaFiles.map(async (name) => {
        const fp = path.join(CACHE_DIR, name);
        const st = await stat(fp).catch(() => null);
        return { fp, mtime: st?.mtimeMs ?? 0 };
      })
    );
    withStats.sort((a, b) => a.mtime - b.mtime);
    const toRemove = withStats.slice(0, withStats.length - MAX_CACHED_FILES);
    await Promise.all(toRemove.map((f) => unlink(f.fp).catch(() => {})));
  } catch {
    /* ignore */
  }
}

async function checkExistingCachedFile(safeId: string): Promise<CachedAudioFile | null> {
  for (const ext of ['m4a', 'mp3'] as const) {
    const fp = path.join(CACHE_DIR, `${safeId}.${ext}`);
    try {
      const st = await stat(fp);
      if (st.size > 200_000) {
        const now = new Date();
        void utimes(fp, now, now).catch(() => {});
        return {
          filePath: fp,
          mimeType: ext === 'm4a' ? 'audio/mp4' : 'audio/mpeg',
          size: st.size,
          ext,
        };
      }
    } catch {
      /* not cached */
    }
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

  const existing = await checkExistingCachedFile(safeId);
  if (existing) return existing;

  const running = inFlight.get(safeId);
  if (running) return running;

  const job = (async (): Promise<CachedAudioFile | null> => {
    try {
      await mkdir(CACHE_DIR, { recursive: true });

      let artist = (params.artist ?? '').trim();
      let title = (params.title ?? '').trim();
      let duration = Math.max(0, Math.round(params.duration ?? 0));
      let isrc = params.isrc;

      // Hydrate metadata from Deezer / iTunes if caller didn't pass query params
      if ((!artist || !title) && params.trackId.startsWith('dz_')) {
        try {
          const r = await fetch(`https://api.deezer.com/track/${encodeURIComponent(params.trackId.slice(3))}`, {
            signal: AbortSignal.timeout(5000),
          });
          if (r.ok) {
            const dz = (await r.json()) as {
              title?: string;
              duration?: number;
              isrc?: string;
              artist?: { name?: string };
            };
            artist = dz.artist?.name ?? artist;
            title = dz.title ?? title;
            duration = Math.round(dz.duration ?? duration);
            isrc = dz.isrc ?? isrc;
          }
        } catch {
          /* ignore */
        }
      } else if ((!artist || !title) && params.trackId.startsWith('it_')) {
        try {
          const r = await fetch(
            `https://itunes.apple.com/lookup?id=${encodeURIComponent(params.trackId.slice(3))}&country=ru`,
            { signal: AbortSignal.timeout(5000) }
          );
          if (r.ok) {
            const j = (await r.json()) as {
              results?: Array<{ artistName?: string; trackName?: string; trackTimeMillis?: number }>;
            };
            const it = j.results?.[0];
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

      if (!title) return null;

      // 1. Check if user linked a custom direct audio URL or official YouTube candidates
      const resolved = await resolveOfficialFullTrack({
        trackId: params.trackId,
        artist,
        title,
        duration,
        isrc,
      });

      if (resolved.directAudioUrl && resolved.directAudioUrl.includes('/api/stream/up_')) {
        try {
          const directRes = await fetch(resolved.directAudioUrl, { signal: AbortSignal.timeout(15000) });
          if (directRes.ok) {
            const buf = Buffer.from(await directRes.arrayBuffer());
            if (buf.length > 250_000) {
              const ct = directRes.headers.get('content-type') ?? '';
              const ext: 'm4a' | 'mp3' = ct.includes('mp4') || ct.includes('m4a') ? 'm4a' : 'mp3';
              const finalPath = path.join(CACHE_DIR, `${safeId}.${ext}`);
              const tmpPath = `${finalPath}.${Date.now()}.tmp`;
              await writeFile(tmpPath, buf);
              await rename(tmpPath, finalPath);
              void pruneAudioCacheIfNeeded();
              return {
                filePath: finalPath,
                mimeType: ext === 'm4a' ? 'audio/mp4' : 'audio/mpeg',
                size: buf.length,
                ext,
              };
            }
          }
        } catch {
          /* fall through to VISIONOS */
        }
      }

      // Helper: atomically cache a standard M4A buffer.
      const saveM4a = async (
        buf: Buffer,
        source: 'youtube' | 'soundcloud' | 'direct' | 'deezer_preview' | 'itunes_preview',
        videoId?: string
      ): Promise<CachedAudioFile> => {
        const finalPath = path.join(CACHE_DIR, `${safeId}.m4a`);
        const tmpPath = `${finalPath}.${Date.now()}.tmp`;
        await writeFile(tmpPath, buf);
        await rename(tmpPath, finalPath);
        void pruneAudioCacheIfNeeded();
        return {
          filePath: finalPath,
          mimeType: 'audio/mp4',
          size: buf.length,
          ext: 'm4a',
          videoId,
          ssUrl: videoId ? (toSsYoutubeUrl(videoId) ?? undefined) : undefined,
          source,
        };
      };

     const attemptedVideos = new Set<string>();
      const tryYoutubeCandidates = async (videos: string[]): Promise<CachedAudioFile | null> => {
        for (const vid of videos.slice(0, 2)) {
          if (!vid || attemptedVideos.has(vid)) continue;
          attemptedVideos.add(vid);

          // 1. Try Cobalt public API first (bypasses Vercel AWS IP blocks for YouTube - Topic)
          const cobalt = await fetchCobaltYoutubeAudio(vid);
          if (cobalt && cobalt.buffer.length > 300_000) {
            const finalPath = path.join(CACHE_DIR, `${safeId}.${cobalt.ext}`);
            const tmpPath = `${finalPath}.${Date.now()}.tmp`;
            await writeFile(tmpPath, cobalt.buffer);
            await rename(tmpPath, finalPath);
            void pruneAudioCacheIfNeeded();
            return {
              filePath: finalPath,
              mimeType: cobalt.ext === 'm4a' ? 'audio/mp4' : 'audio/mpeg',
              size: cobalt.buffer.length,
              ext: cobalt.ext,
              videoId: vid,
              ssUrl: toSsYoutubeUrl(vid) ?? undefined,
              source: 'youtube',
            };
          }

          // 2. Fallback to direct VISIONOS extractor
          const extracted = await fetchYoutubeVisionOsM4a(vid);
          if (extracted && extracted.buffer.length > 300_000) {
            return saveM4a(extracted.buffer, 'youtube', vid);
          }
        }
        return null;
      };

      const candidates =
        resolved.youtubeCandidates.length > 0
          ? resolved.youtubeCandidates
          : resolved.youtubeId
            ? [resolved.youtubeId]
            : [];

      // Run YouTube + SoundCloud IN PARALLEL so Vercel doesn't waste 20s waiting on blocked YouTube IPs
      const ytTask = tryYoutubeCandidates(candidates);
      const scTask =
        artist && title
          ? fetchSoundCloudFullM4a({ artist, title, duration }).then((buf) =>
              buf && buf.length > 300_000 ? saveM4a(buf, 'soundcloud') : null
            )
          : Promise.resolve(null);

      // Return whichever full studio track finishes first!
      const fastWinner = await new Promise<CachedAudioFile | null>((resolve) => {
        let pending = 2;
        const onDone = (res: CachedAudioFile | null) => {
          if (res) {
            resolve(res);
            return;
          }
          pending -= 1;
          if (pending <= 0) resolve(null);
        };
        void ytTask.then(onDone);
        void scTask.then(onDone);
      });

      if (fastWinner) return fastWinner;

      // Fresh search fallback if cached candidates failed
      const refreshed = await resolveOfficialFullTrack({
        trackId: params.trackId,
        artist,
        title,
        duration,
        isrc,
        forceRefresh: true,
      });
      const refreshedCandidates =
        refreshed.youtubeCandidates.length > 0
          ? refreshed.youtubeCandidates
          : refreshed.youtubeId
            ? [refreshed.youtubeId]
            : [];
      const refreshedYoutube = await tryYoutubeCandidates(refreshedCandidates);
      if (refreshedYoutube) return refreshedYoutube;
      // 5. FreeToUse v3 — officially licensed full MP3s (no API key).
      if (artist && title) {
        const ftuBuf = await fetchFreeToUseExactMp3({ artist, title, duration });
        if (ftuBuf && ftuBuf.length > 300_000) {
          const finalPath = path.join(CACHE_DIR, `${safeId}.mp3`);
          const tmpPath = `${finalPath}.${Date.now()}.tmp`;
          await writeFile(tmpPath, ftuBuf);
          await rename(tmpPath, finalPath);
          void pruneAudioCacheIfNeeded();
          return {
            filePath: finalPath,
            mimeType: 'audio/mpeg',
            size: ftuBuf.length,
            ext: 'mp3',
            source: 'freetouse',
          };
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
      
