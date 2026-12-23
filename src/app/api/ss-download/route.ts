import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { uploadedTracks } from '@/db/schema';
import { extractFullTrackViaSsYoutube } from '@/lib/audio-extractor';
import { mapUploadedRow, resolveOfficialFullTrack, searchUnifiedCatalog } from '@/lib/catalog';
import { extractYoutubeVideoId, toSsYoutubeUrl } from '@/lib/ss-youtube';
export const maxDuration = 100;
export const dynamic = 'force-dynamic';
export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const id = params.get('id');
  const input = params.get('url');
  if (input) {
    const file = await extractFullTrackViaSsYoutube(input);
    if (!file) return NextResponse.json({ error: 'Запись недоступна' }, { status: 404 });
    return new Response(new Uint8Array(file.buffer), {
      headers: { 'Content-Type': 'audio/mp4', 'X-Youtube-Id': file.videoId },
    });
  }
  if (!id || !/^[\w-]{1,96}$/.test(id) || id.startsWith('rd_')) return new Response(null, { status: 400 });
  const target = new URL('/api/stream/' + id, req.url);
  target.search = params.toString();
  target.searchParams.delete('warm');
  target.searchParams.set('dl', '1');
  return NextResponse.redirect(target);
}

export async function POST(req: NextRequest) {
  if (!process.env.DATABASE_URL) return Response.json({ error: 'База данных не подключена' }, { status: 503 });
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
      const found = await searchUnifiedCatalog(input, { includeIndie: false });
      const song = found.tracks[0];
      if (song) videoId = (await resolveOfficialFullTrack({ ...song, trackId: song.id })).youtubeId;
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

    const storedName = 'yt:' + videoId;

    const finalTitle = (body.title ?? '').trim() || extracted.title;
    const finalArtist = (body.artist ?? '').trim() || extracted.artist;

    const [inserted] = await db
      .insert(uploadedTracks)
      .values({
        title: finalTitle,
        artist: finalArtist,
        album: 'Импорт из YouTube',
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
  } catch {
    return NextResponse.json(
      { error: 'Ошибка импорта из YouTube' },
      { status: 500 }
    );
  }
}
