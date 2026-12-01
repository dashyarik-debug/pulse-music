import { NextRequest, NextResponse } from 'next/server';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const directUrl = searchParams.get('url');
  const ytId = (searchParams.get('ytId') || '').trim();
  const artist = (searchParams.get('artist') || '').trim();
  const title = (searchParams.get('title') || '').trim();

  let audioUrl = directUrl;

  if (!audioUrl) {
    const origin = new URL(req.url).origin;
    const params = new URLSearchParams();
    if (ytId) params.set('ytId', ytId);
    if (artist) params.set('artist', artist);
    if (title) params.set('title', title);

    const streamRes = await fetch(origin + '/api/stream?' + params.toString(), {
      cache: 'no-store',
    }).catch(() => null);
    const streamData = streamRes ? await streamRes.json().catch(() => null) : null;
    audioUrl = streamData?.url || null;
  }

  if (!audioUrl) {
    return NextResponse.json({ error: 'Audio stream unavailable' }, { status: 502 });
  }

  const upstream = await fetch(audioUrl, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
    },
  });

  if (!upstream.ok || !upstream.body) {
    return NextResponse.json({ error: 'Failed to fetch audio' }, { status: 502 });
  }

  return new NextResponse(upstream.body, {
    status: 200,
    headers: {
      'Content-Type': upstream.headers.get('Content-Type') || 'audio/mpeg',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
    },
  });
}
