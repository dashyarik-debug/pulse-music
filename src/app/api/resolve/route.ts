import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { trackResolutions } from '@/db/schema';
import { releaseIds } from '@/lib/releases';
import {
  extractYoutubeId,
  resolveOfficialFullTrack,
  searchYoutubeFullTrackCandidates,
  within,
} from '@/lib/catalog';

export const maxDuration = 100;
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const trackId = (sp.get('id') ?? '').trim();
  const artist = (sp.get('artist') ?? '').trim();
  const title = (sp.get('title') ?? '').trim();
  const duration = Math.max(0, Math.round(Number(sp.get('duration')) || 0));
  const isrc = (sp.get('isrc') ?? '').trim() || undefined;

  if (
    !/^(dz|it)_\d+$/.test(trackId) ||
    !artist ||
    !title ||
    title.length > 250 ||
    artist.length > 200 ||
    !Number.isFinite(duration) ||
    duration <= 35 ||
    duration > 1800
  ) {
    return NextResponse.json(
      { youtubeId: null, youtubeCandidates: [], directAudioUrl: null, source: 'invalid', versionLabel: null },
      { status: 400 },
    );
  }

  if (sp.get('mode') === 'recording') {
    const known = releaseIds({ id: trackId, title, artist, duration });
    const ids = known.length
      ? known
      : (
          await within(
            searchYoutubeFullTrackCandidates({ artist, title, duration, recordingOnly: true }),
            8500,
            [],
          )
        ).map((t) => t.videoId);
    return NextResponse.json(
      { youtubeCandidates: ids },
      { status: ids.length ? 200 : 404, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }
  const result = await resolveOfficialFullTrack({ trackId, artist, title, duration, isrc });
  return NextResponse.json(result);
}

export async function POST(req: NextRequest) {
  if (!process.env.DATABASE_URL)
    return Response.json({ error: 'База данных не подключена' }, { status: 503 });
  try {
    const body = (await req.json()) as {
      trackId?: string;
      url?: string;
    };
    const trackId = (body.trackId ?? '').trim();
    const rawUrl = (body.url ?? '').trim();

    if (!trackId) {
      return NextResponse.json({ error: 'trackId required' }, { status: 400 });
    }

    if (!rawUrl) {
      await db
        .insert(trackResolutions)
        .values({ trackId, youtubeId: null, youtubeCandidates: [], directAudioUrl: null, source: 'cleared' })
        .onConflictDoUpdate({
          target: trackResolutions.trackId,
          set: {
            youtubeId: null,
            youtubeCandidates: [],
            directAudioUrl: null,
            source: 'cleared',
            updatedAt: new Date(),
          },
        });
      return NextResponse.json({ ok: true, youtubeId: null, youtubeCandidates: [], directAudioUrl: null });
    }

    const ytId = extractYoutubeId(rawUrl);
    const isDirectHttp = !ytId && /^https:\/\/\S+/i.test(rawUrl);

    if (!ytId && !isDirectHttp) {
      return NextResponse.json(
        {
          error:
            'Укажи ссылку на YouTube (youtube.com / youtu.be) или прямую ссылку на полный аудиофайл (MP3/M4A/FLAC)',
        },
        { status: 400 },
      );
    }

    const youtubeId = ytId ?? null;
    const youtubeCandidates = ytId ? [ytId] : [];
    const directAudioUrl = isDirectHttp ? rawUrl : null;

    await db
      .insert(trackResolutions)
      .values({ trackId, youtubeId, youtubeCandidates, directAudioUrl, source: 'user' })
      .onConflictDoUpdate({
        target: trackResolutions.trackId,
        set: { youtubeId, youtubeCandidates, directAudioUrl, source: 'user', updatedAt: new Date() },
      });

    return NextResponse.json({ ok: true, youtubeId, youtubeCandidates, directAudioUrl, source: 'user' });
  } catch {
    return NextResponse.json({ error: 'Не удалось сохранить ссылку' }, { status: 500 });
  }
}
