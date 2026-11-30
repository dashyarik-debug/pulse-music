import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { trackResolutions } from '@/db/schema';
import { resolveOfficialFullTrack } from '@/lib/catalog';
import { extractYoutubeId } from '@/lib/ss-youtube';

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
    // Use proxy URL if available (e.g., on Vercel to avoid 403/404 from direct YouTube requests)
    const ytProxyUrl = process.env.YT_PROXY_URL;
    let result;

    if (ytProxyUrl) {
      // Route through proxy to avoid direct YouTube requests from Vercel
      const proxyRes = await fetch(`${ytProxyUrl}/youtube-search`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML like Gecko) Chrome/126.0.0.0 Safari/537.36',
        },
        body: JSON.stringify({
          trackId,
          artist,
          title,
          duration,
        }),
      });
      if (!proxyRes.ok) throw new Error('Proxy error');
      const proxyData = (await proxyRes.json()) as { youtubeId?: string };
      result = { youtubeId: proxyData.youtubeId, source: 'proxy' };
    } else {
      result = await resolveOfficialFullTrack({
        trackId,
        artist,
        title,
        duration,
      });
    }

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
