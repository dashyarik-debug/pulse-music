import { NextRequest, NextResponse } from 'next/server';

const PIPED_INSTANCES = [
'https://pipedapi.kavin.rocks',
'https://pipedapi.adminforge.de',
'https://api.piped.private.coffee',
'https://pipedapi.leptons.xyz', 
];

async function getAudioStreamUrl(videoId: string): Promise<string | null> {
  for (const base of PIPED_INSTANCES) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 4500);
      const res = await fetch(base + '/streams/' + encodeURIComponent(videoId), {
        signal: ctrl.signal,
        cache: 'no-store',
      });
      clearTimeout(t);
      if (!res.ok) continue;
      const data = await res.json();
      const streams: Array<{ url?: string; mimeType?: string; bitrate?: number }> = data?.audioStreams ?? [];
      const sorted = streams
        .filter((s) => s.url && (s.mimeType?.includes('audio/mp4') || s.mimeType?.includes('audio/webm')))
        .sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0));
      const best = sorted.at(0);
      if (best?.url) return best.url;
    } catch {
      continue;
    }
  }
  return null;
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const directUrl = searchParams.get('url');
  const artist = (searchParams.get('artist') || '').trim();
  const title = (searchParams.get('title') || '').trim();
  let videoId = searchParams.get('ytId') || null;

  let audioUrl = directUrl;

  if (!audioUrl) {
    if (!videoId && (artist || title)) {
      const origin = new URL(req.url).origin;
      const ytRes = await fetch(
        origin + '/api/yt-id?artist=' + encodeURIComponent(artist) + '&title=' + encodeURIComponent(title),
        { cache: 'no-store' }
      ).catch(() => null);
      const ytData = ytRes ? await ytRes.json().catch(() => null) : null;
      videoId = ytData?.youtubeId || null;
    }

    if (videoId) {
      audioUrl = await getAudioStreamUrl(videoId);
    }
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
      'Content-Type': upstream.headers.get('Content-Type') || 'audio/mp4',
      'Cache-Control': 'no-store',
    },
  });
}
