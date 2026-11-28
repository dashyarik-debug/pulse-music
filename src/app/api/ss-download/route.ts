import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { trackResolutions, uploadedTracks } from '@/db/schema';
import { AUDIUS_HOSTS } from '@/lib/audius';
import { extractFullTrackViaSsYoutube, getOrBuildCachedFullAudio } from '@/lib/audio-extractor';
import { mapUploadedRow, resolveOfficialFullTrack } from '@/lib/catalog';
import { extractYoutubeVideoId, toSsYoutubeUrl } from '@/lib/ss-youtube';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const UPLOAD_DIR = path.join(process.cwd(), 'data', 'uploads');

/**
 * GET /api/ss-download
 * Converts any catalog track (or YouTube / ssyoutube URL) via our automatic `ss`-YouTube
 * server pipeline and streams the full audio bytes directly INTO the app's IndexedDB storage.
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const id = (sp.get('id') ?? '').trim();
  const rawUrl = (sp.get('url') ?? '').trim();
  const artist = (sp.get('artist') ?? '').trim();
  const title = (sp.get('title') ?? '').trim();
  const duration = Math.max(0, Math.round(Number(sp.get('duration')) || 0));
  const isrc = (sp.get('isrc') ?? '').trim() || undefined;

  // Case A: Direct YouTube / ssyoutube URL
  if (rawUrl) {
    const extracted = await extractFullTrackViaSsYoutube(rawUrl);
    if (!extracted) {
      return NextResponse.json({ error: 'Не удалось извлечь аудио по ссылке YouTube' }, { status: 404 });
    }
    return new Response(new Uint8Array(extracted.buffer), {
      status: 200,
      headers: {
        'Content-Type': 'audio/mp4',
        'Content-Length': String(extracted.buffer.length),
        'X-SS-Url': extracted.ssUrl,
        'X-Youtube-Id': extracted.videoId,
        'Cache-Control': 'private, no-store',
      },
    });
  }

  if (!id) {
    return NextResponse.json({ error: 'Missing track id' }, { status: 400 });
  }

  // Case B: Already uploaded track in PostgreSQL (up_*)
  if (id.startsWith('up_')) {
    const numId = Number(id.slice(3));
    const rows = await db.select().from(uploadedTracks).where(eq(uploadedTracks.id, numId)).limit(1);
    const row = rows[0];
    if (!row) return NextResponse.json({ error: 'Трек не найден' }, { status: 404 });

    if (/^https?:\/\//i.test(row.fileName)) {
      const upstream = await fetch(row.fileName, { signal: AbortSignal.timeout(15000) });
      if (!upstream.ok) return NextResponse.json({ error: 'Источник недоступен' }, { status: 502 });
      const buf = Buffer.from(await upstream.arrayBuffer());
      return new Response(new Uint8Array(buf), {
        status: 200,
        headers: {
          'Content-Type': upstream.headers.get('content-type') ?? (row.mimeType || 'audio/mpeg'),
          'Content-Length': String(buf.length),
          'Cache-Control': 'private, no-store',
        },
      });
    }

    const fullPath = path.join(UPLOAD_DIR, path.basename(row.fileName));
    const st = await stat(fullPath).catch(() => null);
    if (!st) return NextResponse.json({ error: 'Аудиофайл не найден' }, { status: 404 });
    const stream = createReadStream(fullPath);
    return new Response(Readable.toWeb(stream) as ReadableStream, {
      status: 200,
      headers: {
        'Content-Type': row.mimeType || 'audio/mp4',
        'Content-Length': String(st.size),
        'Cache-Control': 'private, no-store',
      },
    });
  }

  // Case C: Free full-length Audius track (au_*)
  if (id.startsWith('au_')) {
    const rawAuId = id.slice(3);
    for (const host of AUDIUS_HOSTS) {
      try {
        const upstream = await fetch(`${host}/v1/tracks/${encodeURIComponent(rawAuId)}/stream`, {
          redirect: 'follow',
          signal: AbortSignal.timeout(15000),
        });
        if (!upstream.ok) continue;
        const headers = new Headers({
          'Content-Type': upstream.headers.get('content-type') ?? 'audio/mpeg',
          'Cache-Control': 'private, no-store',
        });
        const cl = upstream.headers.get('content-length');
        if (cl) headers.set('Content-Length', cl);
        return new Response(upstream.body, { status: 200, headers });
      } catch {
        continue;
      }
    }
    return NextResponse.json({ error: 'Поток временно недоступен' }, { status: 502 });
  }

  // Case D: Official catalog track (dz_* / it_*) -> Automatic `ss` YouTube extraction into app!
  const cached = await getOrBuildCachedFullAudio({
    trackId: id,
    artist: artist || undefined,
    title: title || undefined,
    duration: duration || undefined,
    isrc,
  });

  if (!cached) {
    return NextResponse.json({ error: 'Не удалось скачать полную дорожку трека' }, { status: 404 });
  }

  // Look up resolved YouTube ID if cached file came from disk without runtime metadata
  let ssUrl = cached.ssUrl;
  let videoId = cached.videoId;
  if (!ssUrl) {
    try {
      const hit = await db.select().from(trackResolutions).where(eq(trackResolutions.trackId, id)).limit(1);
      if (hit[0]?.youtubeId) {
        videoId = hit[0].youtubeId;
        ssUrl = toSsYoutubeUrl(videoId) ?? undefined;
      }
    } catch {
      /* ignore */
    }
  }

  const stream = createReadStream(cached.filePath);
  const headers = new Headers({
    'Content-Type': cached.mimeType,
    'Content-Length': String(cached.size),
    'Cache-Control': 'private, no-store',
  });
  if (ssUrl) headers.set('X-SS-Url', ssUrl);
  if (videoId) headers.set('X-Youtube-Id', videoId);
  headers.set('X-Pulse-Source', cached.source ?? 'multi_source_cache');

  return new Response(Readable.toWeb(stream) as ReadableStream, {
    status: 200,
    headers,
  });
}

/**
 * POST /api/ss-download
 * Downloads ANY YouTube link (automatically transformed to `ssyoutube.com/watch?v=...`)
 * or song query directly INTO the app's permanent PostgreSQL library (`uploaded_tracks`).
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      url?: string;
      title?: string;
      artist?: string;
      deviceId?: string;
    };

    const input = (body.url ?? '').trim();
    if (!input) {
      return NextResponse.json({ error: 'Вставь ссылку на YouTube или название трека' }, { status: 400 });
    }

    let videoId = extractYoutubeVideoId(input);

    // If user typed a song name instead of a URL, find the official YouTube video ID first
    if (!videoId) {
      const resolved = await resolveOfficialFullTrack({
        trackId: `ss_query_${Date.now()}`,
        artist: (body.artist ?? '').trim(),
        title: input,
      });
      videoId = resolved.youtubeId;
    }

    if (!videoId) {
      return NextResponse.json(
        { error: 'Не удалось найти трек на YouTube. Проверь ссылку (youtube.com / youtu.be)' },
        { status: 404 }
      );
    }

    const ssUrl = toSsYoutubeUrl(videoId) ?? `https://www.ssyoutube.com/watch?v=${videoId}`;
    const extracted = await extractFullTrackViaSsYoutube(ssUrl);
    if (!extracted) {
      return NextResponse.json(
        { error: 'Не удалось извлечь аудиодорожку с YouTube для этого ролика' },
        { status: 502 }
      );
    }

    await mkdir(UPLOAD_DIR, { recursive: true });
    const storedName = `ss-${videoId}-${Date.now()}-${randomUUID().slice(0, 6)}.m4a`;
    await writeFile(path.join(UPLOAD_DIR, storedName), extracted.buffer);

    const finalTitle = (body.title ?? '').trim() || extracted.title;
    const finalArtist = (body.artist ?? '').trim() || extracted.artist;

    const [inserted] = await db
      .insert(uploadedTracks)
      .values({
        title: finalTitle,
        artist: finalArtist,
        album: 'Скачано с YouTube (ss)',
        duration: extracted.duration,
        mimeType: 'audio/mp4',
        fileSize: extracted.buffer.length,
        fileName: storedName,
        artworkUrl: extracted.artworkUrl,
        deviceId: (body.deviceId ?? '').trim() || null,
      })
      .returning();

    return NextResponse.json({
      ok: true,
      ssUrl,
      videoId,
      track: mapUploadedRow(inserted),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Ошибка скачивания с YouTube' },
      { status: 500 }
    );
  }
}
