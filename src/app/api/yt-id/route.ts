import { NextRequest, NextResponse } from 'next/server';
import { resolveOfficialFullTrack } from '@/lib/catalog';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const trackId = (sp.get('trackId') ?? '').trim();
  const artist = (sp.get('artist') ?? '').trim();
  const title = (sp.get('title') ?? '').trim();
  const duration = Math.max(0, Math.round(Number(sp.get('duration')) || 0));

  if (!trackId || !title) {
    return NextResponse.json(
      { youtubeId: null, source: 'missing_params' },
      { status: 400 }
    );
  }

  try {
    const result = await resolveOfficialFullTrack({
      trackId,
      artist,
      title,
      duration,
    });

    return NextResponse.json({
      youtubeId: result.youtubeId ?? null,
      directAudioUrl: result.directAudioUrl ?? null,
      source: result.source ?? 'catalog',
    });
  } catch (err) {
    console.error('yt-id resolver error:', err);
    return NextResponse.json(
      { youtubeId: null, source: 'error' },
      { status: 500 }
    );
  }
}
