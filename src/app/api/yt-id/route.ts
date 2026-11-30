import { NextRequest, NextResponse } from 'next/server';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const artist = (searchParams.get('artist') || '').trim();
  const title = (searchParams.get('title') || '').trim();

  if (!artist && !title) {
    return NextResponse.json({ youtubeId: null, source: 'missing_params' });
  }

  const apiKey = process.env.YOUTUBE_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ youtubeId: null, source: 'no_api_key' });
  }

  const apiUrl = new URL('https://googleapis.com');
  apiUrl.pathname = '/youtube/v3/search';
  apiUrl.searchParams.set('part', 'snippet');
  apiUrl.searchParams.set('type', 'video');
  apiUrl.searchParams.set('maxResults', '3');
  apiUrl.searchParams.set('q', artist + ' - ' + title);
  apiUrl.searchParams.set('key', apiKey);

  try {
    const res = await fetch(apiUrl.toString(), { cache: 'no-store' });
    const data = await res.json();

    if (!res.ok) {
      const msg = data && data.error && data.error.message ? data.error.message : 'http_' + res.status;
      return NextResponse.json({ youtubeId: null, source: msg });
    }

    const items = Array.isArray(data.items) ? data.items : [];
    const first = items.shift();
    const videoId = first && first.id && first.id.videoId ? first.id.videoId : null;

    return NextResponse.json({
      youtubeId: videoId,
      directAudioUrl: null,
      source: videoId ? 'youtube_v3' : 'empty_items',
    });
  } catch (e) {
    return NextResponse.json({
      youtubeId: null,
      source: e instanceof Error ? e.message : 'fetch_error',
    });
  }
}
