import { NextRequest, NextResponse } from 'next/server';

const COBALT_INSTANCES = [
  'https://' + 'api.cobalt.tools',
  'https://' + 'cobalt-api.kwiatekmiki.com',
  'https://' + 'cobalt.canine.tools',
  'https://' + 'co.wuk.sh',
];

  const INVIDIOUS_INSTANCES = [
  'https://' + 'inv.nadeko.net',
  'https://' + 'invidious.nerdvpn.de',
  'https://' + 'iv.datura.network',
  'https://' + 'invidious.fdn.fr',
];
async function resolveViaCobalt(videoId: string): Promise<string | null> {
  
const ytUrl = 'https://' + 'www.youtube.com' + '/watch?v=' + encodeURIComponent(videoId);
  for (const base of COBALT_INSTANCES) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 5000);
      const res = await fetch(base + '/', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'User-Agent': 'PulseMusic/1.0',
        },
        body: JSON.stringify({
          url: ytUrl,
          downloadMode: 'audio',
          audioFormat: 'mp3',
          audioBitrate: '128',
        }),
        signal: ctrl.signal,
        cache: 'no-store',
      });
      clearTimeout(t);
      if (!res.ok) continue;
      const data = await res.json();
      if (typeof data?.url === 'string' && data.url.startsWith('http')) {
        return data.url;
      }
    } catch {
      continue;
    }
  }
  return null;
}

async function resolveViaInvidious(videoId: string): Promise<string | null> {
  for (const base of INVIDIOUS_INSTANCES) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 4500);
      const res = await fetch(base + '/api/v1/videos/' + encodeURIComponent(videoId), {
        signal: ctrl.signal,
        cache: 'no-store',
      });
      clearTimeout(t);
      if (!res.ok) continue;
      const data = await res.json();
      const formats: Array<{ url?: string; type?: string; bitrate?: string | number }> =
        data?.adaptiveFormats ?? [];
      const audioOnly = formats
        .filter((f) => f.url && (f.type?.includes('audio/mp4') || f.type?.includes('audio/webm')))
        .sort((a, b) => Number(b.bitrate ?? 0) - Number(a.bitrate ?? 0));
      const best = audioOnly.at(0);
      if (best?.url) return best.url;
    } catch {
      continue;
    }
  }
  return null;
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const ytId = (searchParams.get('ytId') || '').trim();
  const artist = (searchParams.get('artist') || '').trim();
  const title = (searchParams.get('title') || '').trim();

  let videoId = ytId;

  if (!videoId && (artist || title)) {
    const origin = new URL(req.url).origin;
    const ytRes = await fetch(
      origin + '/api/yt-id?artist=' + encodeURIComponent(artist) + '&title=' + encodeURIComponent(title),
      { cache: 'no-store' }
    ).catch(() => null);
    const ytData = ytRes ? await ytRes.json().catch(() => null) : null;
    videoId = ytData?.youtubeId || '';
  }

  if (!videoId) {
    return NextResponse.json({ url: null, error: 'missing_yt_id' }, { status: 400 });
  }

  const streamUrl = (await resolveViaCobalt(videoId)) ?? (await resolveViaInvidious(videoId));

  if (!streamUrl) {
    return NextResponse.json({ url: null, error: 'stream_not_resolved' }, { status: 502 });
  }

  return NextResponse.json({ url: streamUrl, youtubeId: videoId });
}
