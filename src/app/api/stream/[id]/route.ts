import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { trackResolutions, uploadedTracks } from '@/db/schema';
import { AUDIUS_HOSTS } from '@/lib/audius';
import { renderAudio } from '@/lib/audio-extractor';
import { sanitizeFilename } from '@/lib/format';
import { resolveRadioStreamById } from '@/lib/radio';

export const maxDuration = 105;
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const PASSTHROUGH = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified'];
const UPLOAD_DIR = path.join(process.cwd(), 'data', 'uploads');

function buildDownloadDisposition(sp: URLSearchParams, ext = 'm4a'): string {
  const artist = sanitizeFilename(sp.get('artist') ?? '');
  const title = sanitizeFilename(sp.get('title') ?? 'track');
  const base = [artist, title].filter(Boolean).join(' - ') || 'pulse-track';
  const ascii = base.replace(/[^\x20-\x7E]/g, '_') || 'pulse-track';
  return `attachment; filename="${ascii}.${ext}"; filename*=UTF-8''${encodeURIComponent(base)}.${ext}`;
}

function streamLocalFileWithRange(opts: {
  fullPath: string;
  total: number;
  mimeType: string;
  ext: string;
  range: string | null;
  isDownload: boolean;
  sp: URLSearchParams;
  source?: string;
}): Response {
  const { fullPath, total, mimeType, ext, range, isDownload, sp, source } = opts;
  const headers = new Headers({
    'content-type': mimeType,
    'accept-ranges': 'bytes',
    'cache-control': isDownload ? 'private, no-store' : 'private, max-age=3600',
  });
  if (source) headers.set('X-Pulse-Source', source);

  if (isDownload) {
    headers.set('content-disposition', buildDownloadDisposition(sp, ext));
  }

  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (m) {
      let start = m[1] ? parseInt(m[1], 10) : 0;
      let end = m[2] ? Math.min(parseInt(m[2], 10), total - 1) : total - 1;
      if (!m[1] && m[2]) {
        // Suffix byte range: bytes=-500
        const suffixLen = parseInt(m[2], 10);
        start = Math.max(0, total - suffixLen);
        end = total - 1;
      }
      if (start >= total || start > end || Number.isNaN(start) || Number.isNaN(end)) {
        headers.set('content-range', `bytes */${total}`);
        return new Response(null, { status: 416, headers });
      }
      headers.set('content-range', `bytes ${start}-${end}/${total}`);
      headers.set('content-length', String(end - start + 1));
      const nodeStream = createReadStream(fullPath, { start, end });
      return new Response(Readable.toWeb(nodeStream) as ReadableStream, { status: 206, headers });
    }
  }

  headers.set('content-length', String(total));
  const nodeStream = createReadStream(fullPath);
  return new Response(Readable.toWeb(nodeStream) as ReadableStream, { status: 200, headers });
}

async function proxyUpstreamUrl(
  url: string,
  range: string | null,
  sp: URLSearchParams,
  isLive = false
): Promise<Response> {
  const isDownload = sp.get('dl') === '1' && !isLive;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  const upstream = await fetch(url, {
    redirect: 'follow',
    signal: controller.signal,
    headers: {
      ...(range && !isLive ? { Range: range } : {}),
      'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36',
    },
  }).finally(() => clearTimeout(timer));

  if (!upstream.ok && upstream.status !== 206 && upstream.status !== 304) {
    upstream.body?.cancel().catch(() => {});
    return new Response('Upstream unavailable', { status: upstream.status || 502 });
  }

  const headers = new Headers();
  for (const name of PASSTHROUGH) {
    if (isLive && (name === 'content-length' || name === 'content-range')) continue;
    const v = upstream.headers.get(name);
    if (v) headers.set(name, v);
  }
  if (!headers.get('content-type')) headers.set('content-type', 'audio/mpeg');

  headers.set('cache-control', isLive || isDownload ? 'private, no-store' : 'private, max-age=600');

  if (isDownload) {
    const ct = headers.get('content-type') ?? '';
    const ext = ct.includes('mp4') || ct.includes('m4a') ? 'm4a' : 'mp3';
    headers.set('content-disposition', buildDownloadDisposition(sp, ext));
  }

  return new Response(upstream.body, { status: upstream.status, headers });
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!id || !/^[\w-]{1,96}$/.test(id)) return new Response('Bad id', { status: 400 });

  const sp = req.nextUrl.searchParams;
  const isDownload = sp.get('dl') === '1';
  const isWarm = sp.get('warm') === '1';
  const range = req.headers.get('range');

  async function fromRender(query: URLSearchParams) {
    const media = await renderAudio(query, range, isWarm, req.signal);
    if (isWarm) return NextResponse.json({ ok: media.ok }, { status: media.ok ? 200 : media.status });
    if (!media.ok)
      return new Response(null, {
        status: media.status,
        headers: media.status === 416 ? media.headers : undefined,
      });
    const headers = new Headers({ 'Cache-Control': 'private, no-store', 'X-Pulse-Source': 'render' });
    for (const key of [...PASSTHROUGH, 'x-youtube-id', 'x-duration']) {
      const value = media.headers.get(key);
      if (value) headers.set(key, value);
    }
    if (isDownload) headers.set('Content-Disposition', buildDownloadDisposition(sp));
    return new Response(media.body, { status: media.status, headers });
  }

  // 1. User-uploaded full-length audio file from disk + PostgreSQL
  if (id.startsWith('up_')) {
    if (!process.env.DATABASE_URL) return new Response(null, { status: 503 });
    const numId = Number(id.slice(3));
    if (!Number.isInteger(numId) || numId <= 0) return new Response('Invalid upload id', { status: 400 });

    const rows = await db.select().from(uploadedTracks).where(eq(uploadedTracks.id, numId)).limit(1);
    const row = rows[0];
    if (!row) return new Response('Uploaded track not found', { status: 404 });

    if (/^yt:[\w-]{11}$/.test(row.fileName)) {
      return fromRender(new URLSearchParams({ video: row.fileName.slice(3) }));
    }
    if (isWarm) return NextResponse.json({ ok: true });

    if (/^https?:\/\//i.test(row.fileName)) {
      return NextResponse.redirect(row.fileName);
    }

    const safeFile = path.basename(row.fileName);
    const fullPath = path.join(UPLOAD_DIR, safeFile);
    let fileStat;
    try {
      fileStat = await stat(fullPath);
    } catch {
      return new Response('Audio file missing', { status: 404 });
    }

    const ext = path.extname(safeFile).replace('.', '') || 'mp3';
    return streamLocalFileWithRange({
      fullPath,
      total: fileStat.size,
      mimeType: row.mimeType || 'audio/mpeg',
      ext,
      range,
      isDownload,
      sp,
    });
  }

  // 2. Live Radio stream (24/7 full songs over HTTPS proxy)
  if (id.startsWith('rd_')) {
    if (isWarm) return NextResponse.json({ ok: true });
    const streamUrl = await resolveRadioStreamById(id);
    if (!streamUrl) return new Response('Radio station unavailable', { status: 404 });
    try {
      return await proxyUpstreamUrl(streamUrl, null, sp, true);
    } catch {
      return new Response('Radio stream offline', { status: 502 });
    }
  }

  // 3. Catalog tracks (dz_* / it_*): Native full-length standard M4A/MP3 audio stream (works in background & screen off!)
  if (id.startsWith('dz_') || id.startsWith('it_')) {
    const query = new URLSearchParams({
      artist: sp.get('artist') || '',
      title: sp.get('title') || '',
      duration: sp.get('duration') || '0',
    });
    if (process.env.DATABASE_URL) {
      const [hit] = await db
        .select()
        .from(trackResolutions)
        .where(eq(trackResolutions.trackId, id))
        .limit(1)
        .catch(() => []);
      if (hit && ['user', 'user_upload'].includes(hit.source)) {
        const direct = hit.directAudioUrl;
        const upload = direct?.match(/\/api\/stream\/(up_\d+)$/);
        if (upload)
          return NextResponse.redirect(new URL('/api/stream/' + upload[1] + '?' + sp.toString(), req.url));
        if (direct && /^https:\/\//i.test(direct)) return NextResponse.redirect(direct);
        if (hit.youtubeId) query.set('video', hit.youtubeId);
      }
    }
    return fromRender(query);
  }

  // 4. Open full-length Audius track (au_<id> or legacy unprefixed <id>)
  if (isWarm) return NextResponse.json({ ok: true });
  const audiusId = id.startsWith('au_') ? id.slice(3) : id;
  for (const host of AUDIUS_HOSTS) {
    try {
      const res = await proxyUpstreamUrl(
        `${host}/v1/tracks/${encodeURIComponent(audiusId)}/stream`,
        range,
        sp,
        false
      );
      if (res.ok || res.status === 206 || res.status === 304) return res;
    } catch {
      continue;
    }
  }

  return new Response('Stream temporarily unavailable', { status: 502 });
}
