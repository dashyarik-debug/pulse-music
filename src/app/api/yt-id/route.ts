import { NextRequest, NextResponse } from 'next/server';

const BAD_WORDS = ['unplugged', 'acoustic', 'live', 'cover', 'karaoke', 'remix', 'instrumental', 'slowed', 'reverb'];

function scoreVideo(title: string, wantedTitle: string): number {
  const lower = title.toLowerCase();
  const wantedLower = wantedTitle.toLowerCase();
  let score = 0;

  if (lower.includes('official audio') || lower.includes('topic')) score += 30;
  if (lower.includes('official video') || lower.includes('lyrics')) score += 15;

  for (const word of BAD_WORDS) {
    if (lower.includes(word) && !wantedLower.includes(word)) {
      score -= 50;
    }
  }
  return score;
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const artist = (searchParams.get('artist') || '').trim();
  const title = (searchParams.get('title') || '').trim();

  if (!artist && !title) {
    return NextResponse.json({ youtubeId: null, videoIds: [], source: 'missing_params' });
  }

  const apiKey = process.env.YOUTUBE_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ youtubeId: null, videoIds: [], source: 'no_api_key' });
  }

  const base = ['https:', '', '://googleapis.com', 'youtube', 'v3', 'search'].join('/');
  const apiUrl = new URL(base);
  apiUrl.searchParams.set('part', 'snippet');
  apiUrl.searchParams.set('type', 'video');
  apiUrl.searchParams.set('videoEmbeddable', 'true');
  apiUrl.searchParams.set('maxResults', '8');
  apiUrl.searchParams.set('q', artist + ' ' + title + ' official audio');
  apiUrl.searchParams.set('key', apiKey);

  try {
    const res = await fetch(apiUrl.toString(), { cache: 'no-store' });
    const data = await res.json();

    if (!res.ok) {
      const msg = data?.error?.message || 'http_' + res.status;
      return NextResponse.json({ youtubeId: null, videoIds: [], source: msg });
    }

    const items: Array<{ id?: { videoId?: string }; snippet?: { title?: string } }> = Array.isArray(data.items)
      ? data.items
      : [];

    const ranked = items
      .filter((it) => it.id?.videoId)
      .map((it) => ({
        id: it.id!.videoId!,
        score: scoreVideo(it.snippet?.title || '', title),
      }))
      .sort((a, b) => b.score - a.score);

    const videoIds = ranked.map((r) => r.id);
    const bestId = videoIds.at(0) || null;

    return NextResponse.json({
      youtubeId: bestId,
      videoIds,
      directAudioUrl: null,
      source: bestId ? 'youtube_v3_ranked' : 'empty_items',
    });
  } catch (e) {
    return NextResponse.json({
      youtubeId: null,
      videoIds: [],
      source: e instanceof Error ? e.message : 'fetch_error',
    });
  }
}
