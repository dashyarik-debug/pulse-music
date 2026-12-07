import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db';
import { trackResolutions } from '@/db/schema';
import { resolveOfficialFullTrack } from '@/lib/catalog';
import { extractYoutubeVideoId } from '@/lib/ss-youtube';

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
    // Use YouTube Data API v3 for reliable search
    const apiKey = process.env.YOUTUBE_API_KEY;
    let result;

    if (apiKey) {
      // Query YouTube Data API v3
      const searchUrl = 'https://www.googleapis.com/youtube/v3/search';
      const searchParams = new URLSearchParams({
        q: `${artist} - ${title} official audio`,
        maxResults: '10',
        videoCategoryId: '10',
        key: apiKey,
        part: 'snippet,id',
      });

      const searchRes = await fetch(`${searchUrl}?${searchParams}`);
      if (!searchRes.ok) {
        console.error('YouTube API error:', searchRes.status);
        // Fall back to internal resolution
        result = await resolveOfficialFullTrack({ trackId, artist, title, duration });
      } else {
        const searchData = await searchRes.json();
        const videos = searchData.items?.filter(
          (item: any) => item.id.kind === 'youtube#video'
        ) || [];

        // Rank results with bonuses and penalties
        let bestVideo: { id: string; title: string; channel: string } | null = null;
        let bestScore = -Infinity;

        for (const video of videos) {
          const videoId = video.id.videoId;
          const videoTitle = video.snippet.title;
          const channelTitle = video.snippet.channelTitle;

          let score = 0;

          // Bonus for - Topic suffix
          if (channelTitle.endsWith('- Topic')) score += 10;

          // Bonus for 'official audio' in title
          const lowerTitle = videoTitle.toLowerCase();
          if (lowerTitle.includes('official audio')) score += 15;
          if (lowerTitle.includes('official video')) score += 8;

          // Hard penalty for unwanted content
          const lowerTitleOrChannel = (videoTitle + ' ' + channelTitle).toLowerCase();
          const penalties = ['unplugged', 'acoustic', 'live', 'cover', 'remix', 'slowed'];
          for (const penalty of penalties) {
            if (lowerTitleOrChannel.includes(penalty)) score -= 90;
          }

          // Also check title parts
          const titleParts = videoTitle.split(/\s+/);
          if (titleParts.some((p: string) => penalties.includes(p.toLowerCase()))) {
            score -= 90;
          }

          if (score > bestScore) {
            bestScore = score;
            bestVideo = { id: videoId, title: videoTitle, channel: channelTitle };
          }
        }

        if (bestVideo) {
          result = {
            youtubeId: bestVideo.id,
            videoIds: videos.map((v: any) => v.id.videoId),
            directAudioUrl: null,
            source: 'youtube_v3_studio',
          };
        } else {
          // Fall back to internal resolution
          result = await resolveOfficialFullTrack({ trackId, artist, title, duration });
        }
      }
    } else {
      // No API key, use internal resolution
      result = await resolveOfficialFullTrack({ trackId, artist, title, duration });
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

    return NextResponse.json({ youtubeId: result.youtubeId, videoIds: result.youtubeCandidates, directAudioUrl: result.directAudioUrl, source: result.source });
  } catch (err) {
    console.error('yt-id resolver error:', err);
    return NextResponse.json(
      { youtubeId: null, source: 'error' },
      { status: 500 }
    );
  }
}
