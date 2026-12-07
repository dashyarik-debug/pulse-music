import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import { AUDIUS_HOSTS } from '@/lib/audius';
import { isCoverOrBootleg } from '@/lib/catalog';

export const dynamic = 'force-dynamic';

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 Version/26.0 Safari/605.1.15';

function clean(s: string): string {
  return s
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function resolveYoutubeAudioUrl(videoId: string): Promise<{ url: string; duration: number } | null> {
  try {
    const res = await fetch('https://youtube.com' + '/youtubei/v1/player', {

      method: 'POST',
      cache: 'no-store',
      signal: AbortSignal.timeout(4000),
      headers: { 'Content-Type': 'application/json', 'User-Agent': UA },
      body: JSON.stringify({
        context: { client: { clientName: 'VISIONOS', clientVersion: '1.02', hl: 'ru', gl: 'RU' } },
        videoId,
        contentCheckOk: true,
        racyCheckOk: true,
      }),
    });
    if (!res.ok) return null;

    const data = (await res.json()) as {
      playabilityStatus?: { status?: string };
      videoDetails?: { lengthSeconds?: string };
      streamingData?: {
        adaptiveFormats?: Array<{ itag?: number; url?: string; mimeType?: string }>;
      };
    };

    if (data.playabilityStatus?.status && data.playabilityStatus.status !== 'OK') return null;

    const fmts = data.streamingData?.adaptiveFormats ?? [];
    const fmt =
      fmts.find((f) => f.itag === 140 && f.url) ??
      fmts.find((f) => f.mimeType?.startsWith('audio/mp4') && f.url) ??
      fmts.find((f) => f.mimeType?.startsWith('audio/') && f.url);

    if (!fmt?.url) return null;

    return {
      url: fmt.url,
      duration: Math.max(0, Math.round(Number(data.videoDetails?.lengthSeconds) || 0)),
    };
  } catch {
    return null;
  }
}

async function resolveAudiusUrl(artist: string, title: string): Promise<{ url: string; duration: number } | null> {
  const wTitle = clean(title);
  const mainArtist = artist.split(/,|&|\bfeat\.?\b/i).at(0) ?? artist;
  const wArtist = clean(mainArtist);

  for (const host of AUDIUS_HOSTS.slice(0, 3)) {
    try {
      const qs = new URLSearchParams({ query: `${artist} ${title}`, limit: '15' });
      const res = await fetch(`${host}/v1/tracks/search?${qs.toString()}`, {
        signal: AbortSignal.timeout(3500),
      });
      if (!res.ok) continue;

      const json = (await res.json()) as {
        data?: Array<{ id?: string; title?: string; duration?: number; user?: { name?: string } }>;
      };

      const match = (json.data ?? []).find((t) => {
        if (!t.id || !t.title) return false;
        if (isCoverOrBootleg({ title: t.title, artist: t.user?.name ?? '' })) return false;
        const tTitle = clean(t.title);
        const tArtist = clean(t.user?.name ?? '');
        const titleOk = tTitle.includes(wTitle) || wTitle.includes(tTitle);
        const artistOk = !wArtist || tArtist.includes(wArtist) || tTitle.includes(wArtist);
        return titleOk && artistOk && (!t.duration || t.duration >= 45);
      });

      if (match?.id) {
        return {
          url: `${host}/v1/tracks/${encodeURIComponent(match.id)}/stream`,
          duration: Math.round(match.duration ?? 0),
        };
      }
    } catch {
      continue;
    }
  }
  return null;
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const artist = (searchParams.get('artist') ?? '').trim();
  const title = (searchParams.get('title') ?? '').trim();
  const ytId = (searchParams.get('ytId') ?? '').trim();

  // 1. Try direct YouTube player resolution if ytId is known
  if (ytId) {
    const ytStream = await resolveYoutubeAudioUrl(ytId);
    if (ytStream) {
      return NextResponse.json({ url: ytStream.url, duration: ytStream.duration, videoId: ytId });
    }
  }

  // 2. Fall back to Audius full-track stream by artist + title
  if (artist && title) {
    const audiusStream = await resolveAudiusUrl(artist, title);
    if (audiusStream) {
      return NextResponse.json({ url: audiusStream.url, duration: audiusStream.duration });
    }
  }

  return NextResponse.json({ error: 'Could not resolve playable audio stream' }, { status: 404 });
}
