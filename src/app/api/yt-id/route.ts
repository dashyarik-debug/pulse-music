import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { trackResolutions } from '@/db/schema';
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

    // Save/update the resolution in the database for future cache hits
    await db.insert(trackResolutions).values({
      trackId,
      youtubeId: result.youtubeId,
      youtubeCandidates: result.youtubeCandidates,
      directAudioUrl: result.directAudioUrl,
      source: result.source,
      versionLabel: result.versionLabel,
    }).onConflictDoUpdate({
      target: trackResolutions.trackId,
      set: {
        youtubeId: result.youtubeId,
        youtubeCandidates: result.youtubeCandidates,
        directAudioUrl: result.directAudioUrl,
        source: result.source,
        versionLabel: result.versionLabel,
        updatedAt: new Date(),
      },
    });

    return NextResponse.json({ youtubeId: result.youtubeId, source: result.source });
  } catch (err) {
    console.error('yt-id resolver error:', err);
    return NextResponse.json(
      { youtubeId: null, source: 'error' },
      { status: 500 }
    );
  }
}
