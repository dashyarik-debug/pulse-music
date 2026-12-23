import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { trackResolutions, uploadedTracks } from '@/db/schema';
import { extractFullTrackViaSsYoutube } from '@/lib/audio-extractor';
import { listUploadedTracks, mapUploadedRow } from '@/lib/catalog';
import { extractYoutubeVideoId } from '@/lib/ss-youtube';

export const maxDuration = 100;
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const UPLOAD_DIR = path.join(process.cwd(), 'data', 'uploads');

function parseFilenameMeta(filename: string): { artist: string; title: string } {
  const withoutExt = filename
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/_/g, ' ')
    .trim();
  const parts = withoutExt.split(/\s+[-–—]\s+/);
  if (parts.length >= 2) {
    return {
      artist: parts[0].trim() || 'Мой трек',
      title: parts.slice(1).join(' — ').trim() || withoutExt,
    };
  }
  return { artist: 'Личная фонотека', title: withoutExt || 'Аудиозапись' };
}

export async function GET() {
  const tracks = await listUploadedTracks(100);
  return NextResponse.json({ tracks });
}

export async function POST(req: NextRequest) {
  if (!process.env.DATABASE_URL) return Response.json({ error: 'База данных не подключена' }, { status: 503 });
  try {
    const contentType = req.headers.get('content-type') ?? '';

    // Mode A: Import by direct audio URL (JSON body)
    if (contentType.includes('application/json')) {
      const body = (await req.json()) as {
        audioUrl?: string;
        title?: string;
        artist?: string;
        album?: string;
        artworkUrl?: string;
        duration?: number;
        deviceId?: string;
        attachToTrackId?: string;
      };
      const audioUrl = (body.audioUrl ?? '').trim();
      const ytVid = extractYoutubeVideoId(audioUrl);

      // If user pasted a YouTube or ssyoutube link, automatically convert via `ss` & download real audio into app!
      if (ytVid) {
        const extracted = await extractFullTrackViaSsYoutube(audioUrl);
        if (!extracted) {
          return NextResponse.json({ error: 'Не удалось скачать аудиодорожку с YouTube' }, { status: 502 });
        }
        const storedName = 'yt:' + extracted.videoId;

        const title = (body.title ?? '').trim() || extracted.title;
        const artist = (body.artist ?? '').trim() || extracted.artist;

        const [inserted] = await db
          .insert(uploadedTracks)
          .values({
            title,
            artist,
            album: (body.album ?? '').trim() || 'Импорт из YouTube',
            duration: Math.max(0, Math.round(Number(body.duration) || extracted.duration || 0)),
            mimeType: 'audio/mp4',
            fileSize: extracted.buffer.length,
            fileName: storedName,
            artworkUrl: body.artworkUrl?.trim() || extracted.artworkUrl,
            deviceId: body.deviceId?.trim() || null,
          })
          .returning();

        if (body.attachToTrackId) {
          const internalStream = `${req.nextUrl.origin}/api/stream/up_${inserted.id}`;
          await db
            .insert(trackResolutions)
            .values({
              trackId: body.attachToTrackId,
              directAudioUrl: internalStream,
              source: 'user_upload',
            })
            .onConflictDoUpdate({
              target: trackResolutions.trackId,
              set: {
                directAudioUrl: internalStream,
                youtubeId: null,
                source: 'user_upload',
                updatedAt: new Date(),
              },
            });
        }

        return NextResponse.json({ track: mapUploadedRow(inserted), ssUrl: extracted.ssUrl });
      }

      if (!/^https:\/\/\S+/i.test(audioUrl)) {
        return NextResponse.json(
          { error: 'Укажи ссылку на YouTube или прямую HTTPS ссылку на аудиофайл' },
          { status: 400 }
        );
      }
      const parsed = parseFilenameMeta(audioUrl.split('/').pop()?.split('?')[0] ?? 'Аудио');
      const title = (body.title ?? '').trim() || parsed.title;
      const artist = (body.artist ?? '').trim() || parsed.artist;

      const [inserted] = await db
        .insert(uploadedTracks)
        .values({
          title,
          artist,
          album: (body.album ?? '').trim() || 'Импорт по ссылке',
          duration: Math.max(0, Math.round(Number(body.duration) || 0)),
          mimeType: 'audio/mpeg',
          fileSize: 0,
          fileName: audioUrl,
          artworkUrl: body.artworkUrl?.trim() || null,
          deviceId: body.deviceId?.trim() || null,
        })
        .returning();

      if (body.attachToTrackId) {
        await db
          .insert(trackResolutions)
          .values({
            trackId: body.attachToTrackId,
            directAudioUrl: audioUrl,
            source: 'user_upload',
          })
          .onConflictDoUpdate({
            target: trackResolutions.trackId,
            set: { directAudioUrl: audioUrl, source: 'user_upload', updatedAt: new Date() },
          });
      }

      return NextResponse.json({ track: mapUploadedRow(inserted) });
    }

    // Mode B: Multipart audio file upload from phone / computer
    if (process.env.VERCEL)
      return NextResponse.json({ error: 'Сохрани файл в локальную фонотеку' }, { status: 413 });
    const form = await req.formData();
    const file = form.get('file');
    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json({ error: 'Выбери аудиофайл (MP3, M4A, FLAC, WAV, OGG)' }, { status: 400 });
    }
    if (file.size > 120 * 1024 * 1024) {
      return NextResponse.json({ error: 'Файл слишком большой (макс. 120 МБ)' }, { status: 413 });
    }

    await mkdir(UPLOAD_DIR, { recursive: true });

    const origExt =
      path
        .extname(file.name)
        .toLowerCase()
        .replace(/[^.a-z0-9]/g, '') || '.mp3';
    const storedName = `${Date.now()}-${randomUUID().slice(0, 8)}${origExt}`;
    const buffer = Buffer.from(await file.arrayBuffer());
    await writeFile(path.join(UPLOAD_DIR, storedName), buffer);

    const parsed = parseFilenameMeta(file.name);
    const title = String(form.get('title') ?? '').trim() || parsed.title;
    const artist = String(form.get('artist') ?? '').trim() || parsed.artist;
    const album = String(form.get('album') ?? '').trim() || 'Загружено с устройства';
    const artworkUrl = String(form.get('artworkUrl') ?? '').trim() || null;
    const duration = Math.max(0, Math.round(Number(form.get('duration')) || 0));
    const deviceId = String(form.get('deviceId') ?? '').trim() || null;
    const attachToTrackId = String(form.get('attachToTrackId') ?? '').trim();

    const [inserted] = await db
      .insert(uploadedTracks)
      .values({
        title,
        artist,
        album,
        duration,
        mimeType: file.type || 'audio/mpeg',
        fileSize: file.size,
        fileName: storedName,
        artworkUrl,
        deviceId,
      })
      .returning();

    // If uploaded specifically to attach a full studio file to an existing catalog track:
    if (attachToTrackId) {
      const origin = req.nextUrl.origin;
      const internalStream = `${origin}/api/stream/up_${inserted.id}`;
      await db
        .insert(trackResolutions)
        .values({
          trackId: attachToTrackId,
          directAudioUrl: internalStream,
          source: 'user_upload',
        })
        .onConflictDoUpdate({
          target: trackResolutions.trackId,
          set: { directAudioUrl: internalStream, youtubeId: null, source: 'user_upload', updatedAt: new Date() },
        });
    }

    return NextResponse.json({ track: mapUploadedRow(inserted) });
  } catch {
    return NextResponse.json(
      { error: 'Ошибка загрузки файла' },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  if (!process.env.DATABASE_URL) return Response.json({ error: 'База данных не подключена' }, { status: 503 });
  const raw = (req.nextUrl.searchParams.get('id') ?? '').replace(/^up_/, '');
  const numId = Number(raw);
  if (!Number.isInteger(numId) || numId <= 0) {
    return NextResponse.json({ error: 'Invalid id' }, { status: 400 });
  }
  try {
    const rows = await db.select().from(uploadedTracks).where(eq(uploadedTracks.id, numId)).limit(1);
    if (rows[0] && !rows[0].fileName.startsWith('yt:') && !/^https?:\/\//i.test(rows[0].fileName)) {
      const fullPath = path.join(UPLOAD_DIR, path.basename(rows[0].fileName));
      await unlink(fullPath).catch(() => {});
    }
    await db.delete(uploadedTracks).where(eq(uploadedTracks.id, numId));
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: 'Delete failed' }, { status: 500 });
  }
}
