import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { trackResolutions } from '@/db/schema';
import { resolveOfficialFullTrack } from '@/lib/catalog';
import { detectVersion, requestedAlternate } from '@/lib/version-label';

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
    const apiKey = process.env.YOUTUBE_API_KEY;
    const userWantsAlt = requestedAlternate(title, artist);
    let result: {
      youtubeId: string | null;
      youtubeCandidates: string[];
      directAudioUrl: string | null;
      source: string;
      versionLabel: string | null;
    } | null = null;

    if (apiKey) {
      const searchUrl = new URL('https://' + 'www.googleapis.com');
      searchUrl.pathname = '/youtube/v3/search';
      searchUrl.searchParams.set('q', `${artist} - ${title} official audio`);
      searchUrl.searchParams.set('maxResults', '10');
      searchUrl.searchParams.set('videoCategoryId', '10');
      searchUrl.searchParams.set('type', 'video');
      searchUrl.searchParams.set('key', apiKey);
      searchUrl.searchParams.set('part', 'snippet,id');

      const searchRes = await fetch(searchUrl.toString(), { signal: AbortSignal.timeout(7000) });
      if (searchRes.ok) {
        const searchData = await searchRes.json();
        const videos = (searchData.items ?? []).filter(
          (item: any) => item.id?.kind === 'youtube#video' && item.id?.videoId
        );

        let bestVideo: { id: string; title: string; channel: string } | null = null;
        let bestScore = -Infinity;

        for (const video of videos) {
          const videoId = String(video.id.videoId);
          const videoTitle = String(video.snippet?.title ?? '');
          const channelTitle = String(video.snippet?.channelTitle ?? '');

          const ver = detectVersion(videoTitle, channelTitle);
          if (!userWantsAlt && ver.kind !== 'studio') continue;

          let score = 0;
          if (channelTitle.endsWith('- Topic')) score += 60;
          const lowerTitle = videoTitle.toLowerCase();
          const lowerChannel = channelTitle.toLowerCase();
          if (lowerTitle.includes('official audio')) score += 35;
          if (lowerTitle.includes('official video')) score += 15;
          if (artist && lowerChannel.includes(artist.toLowerCase())) score += 25;

          const penalties = ['unplugged', 'acoustic', 'live', 'cover', 'remix', 'slowed', 'sped up', 'karaoke'];
          const hay = `${lowerTitle} ${lowerChannel}`;
          for (const p of penalties) {
            if (hay.includes(p)) score -= 120;
          }

          if (score > bestScore) {
            bestScore = score;
            bestVideo = { id: videoId, title: videoTitle, channel: channelTitle };
          }
        }

        if (bestVideo && bestScore > -50) {
          result = {
            youtubeId: bestVideo.id,
            youtubeCandidates: videos.map((v: any) => String(v.id.videoId)),
            directAudioUrl: null,
            source: 'youtube_v3_studio',
            versionLabel: null,
          };
        }
      }
    }

    if (!result || !result.youtubeId) {
      const resolved = await resolveOfficialFullTrack({ trackId, artist, title, duration, forceRefresh: true });
      result = {
        youtubeId: resolved.youtubeId ?? null,
        youtubeCandidates: resolved.youtubeCandidates ?? [],
        directAudioUrl: resolved.directAudioUrl ?? null,
        source: resolved.source ?? 'catalog_resolved',
        versionLabel: resolved.versionLabel ?? null,
      };
    }

    if (result.youtubeId) {
      try {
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
      } catch (dbErr) {
        console.warn('Non-fatal DB cache write error in yt-id:', dbErr);
      }
    }

    return NextResponse.json({
      youtubeId: result.youtubeId,
      videoIds: result.youtubeCandidates,
      directAudioUrl: result.directAudioUrl,
      source: result.source,
    });
  } catch (err) {
    console.error('yt-id resolver error:', err);
    return NextResponse.json(
      { youtubeId: null, source: 'error' },
      { status: 500 }
    );
  }
}
