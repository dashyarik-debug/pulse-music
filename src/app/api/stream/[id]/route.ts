import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { trackResolutions, uploadedTracks } from '@/db/schema';
import { AUDIUS_HOSTS } from '@/lib/audius';
import { getOrBuildCachedFullAudio } from '@/lib/audio-extractor';
import { sanitizeFilename } from '@/lib/format';
import { resolveRadioStreamById } from '@/lib/radio';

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

async function proxyUpstreamUrl(url: string, range: string | null, sp: URLSearchParams, isLive = false): Promise<Response> {
  const isDownload = sp.get('dl') === '1' && !isLive;
  const upstream = await fetch(url, {
    redirect: 'follow',
    ...(isLive ? {} : { signal: AbortSignal.timeout(12000) }),
    headers: {
      ...(range && !isLive ? { Range: range } : {}),
      'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36',
    },
  });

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
  if (!isLive && !headers.get('accept-ranges')) headers.set('accept-ranges', 'bytes');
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

  // 1. User-uploaded full-length audio file from disk + PostgreSQL
  if (id.startsWith('up_')) {
    const numId = Number(id.slice(3));
    if (!Number.isInteger(numId) || numId <= 0) return new Response('Invalid upload id', { status: 400 });

    const rows = await db.select().from(uploadedTracks).where(eq(uploadedTracks.id, numId)).limit(1);
    const row = rows[0];
    if (!row) return new Response('Uploaded track not found', { status: 404 });

    if (isWarm) return NextResponse.json({ ok: true });

    if (/^https?:\/\//i.test(row.fileName)) {
      return proxyUpstreamUrl(row.fileName, range, sp, false);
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
    const customUrl = sp.get('u');
    const streamUrl =
      customUrl && /^https?:\/\//i.test(customUrl) ? customUrl : await resolveRadioStreamById(id);
    if (!streamUrl) return new Response('Radio station unavailable', { status: 404 });
    try {
      return await proxyUpstreamUrl(streamUrl, null, sp, true);
    } catch {
      return new Response('Radio stream offline', { status: 502 });
    }
  }

  // 3. Catalog tracks (dz_* / it_*): Direct studio audio stream from our Render yt-dlp server
  if (id.startsWith('dz_') || id.startsWith('it_')) {
    const YTDLP_SERVER = 'https://' + 'pulse-ytdlp-6nyx' + '.onrender.com'; // <-- замените на вашу точную ссылку с Render, если в ней есть суффикс

    if (isWarm) {
      const warmUrl = new URL('/stream', YTDLP_SERVER);
      if (sp.get('artist')) warmUrl.searchParams.set('artist', sp.get('artist')!);
      if (sp.get('title')) warmUrl.searchParams.set('title', sp.get('title')!);
      if (sp.get('duration')) warmUrl.searchParams.set('duration', sp.get('duration')!);
      void fetch(warmUrl.toString()).catch(() => {});
      return NextResponse.json({ ok: true, warmed: true });
    }

    // Check if linked to an internal uploaded file up_*
    try {
      const linked = await db.select().from(trackResolutions).where(eq(trackResolutions.trackId, id)).limit(1);
      const dUrl = linked[0]?.directAudioUrl;
      if (dUrl && dUrl.includes('/api/stream/up_')) {
        const upMatch = dUrl.match(/\/api\/stream\/(up_\d+)/);
        if (upMatch?.[1]) {
          return NextResponse.redirect(new URL(`/api/stream/${upMatch[1]}?${sp.toString()}`, req.nextUrl.origin));
        }
      }
    } catch {
      /* continue */
    }

    const streamUrl = new URL('/stream', YTDLP_SERVER);
    if (sp.get('artist')) streamUrl.searchParams.set('artist', sp.get('artist')!);
    if (sp.get('title')) streamUrl.searchParams.set('title', sp.get('title')!);
    if (sp.get('duration')) streamUrl.searchParams.set('duration', sp.get('duration')!);

    try {
      const upstream = await proxyUpstreamUrl(streamUrl.toString(), range, sp, false);
      if (upstream.ok || upstream.status === 206) {
        return upstream;
      }
    } catch {
      /* fall through to local extractor fallback */
    }

    const cached = await getOrBuildCachedFullAudio({
      trackId: id,
      artist: sp.get('artist') ?? undefined,
      title: sp.get('title') ?? undefined,
      duration: Number(sp.get('duration')) || undefined,
      isrc: sp.get('isrc') ?? undefined,
    });

    if (!cached) {
      return new Response('Full audio stream unavailable', { status: 404 });
    }

    return streamLocalFileWithRange({
      fullPath: cached.filePath,
      total: cached.size,
      mimeType: cached.mimeType,
      ext: cached.ext,
      range,
      isDownload,
      sp,
      source: cached.source ?? 'multi_source_cache',
    });
  }
  // 4. Open full-length Audius track (au_<id> or legacy unprefixed <id>)
  if (isWarm) return NextResponse.json({ ok: true });
  const audiusId = id.startsWith('au_') ? id.slice(3) : id;
  for (const host of AUDIUS_HOSTS) {
    try {
      const res = await proxyUpstreamUrl(`${host}/v1/tracks/${encodeURIComponent(audiusId)}/stream`, range, sp, false);
      if (res.ok || res.status === 206 || res.status === 304) return res;
    } catch {
      continue;
    }
  }

  return new Response('Stream temporarily unavailable', { status: 502 });
}
