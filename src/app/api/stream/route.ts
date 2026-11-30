import { NextRequest, NextResponse } from 'next/server';
import { resolveOfficialFullTrack } from '@/lib/catalog';

const PIPED_INSTANCES = [
  'https://kavin.rocks',
  'https://adminforge.de',
  'https://private.coffee',
  'https://leptons.xyz',
];

const INVIDIOUS_INSTANCES = [
  'https://nadeko.net',
  'https://fdn.fr',
  'https://artemislena.eu',
];

async function fetchWithTimeout(url: string, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
      cache: 'no-store',
    });
  } finally {
    clearTimeout(timer);
  }
}

async function getStreamFromPiped(videoId: string): Promise<{ url: string; duration: number } | null> {
  for (const base of PIPED_INSTANCES) {
    try {
      const res = await fetchWithTimeout(`${base}/streams/${encodeURIComponent(videoId)}`);
      if (!res.ok) continue;
      const data = await res.json();
      const streams: Array<{ url?: string; mimeType?: string; bitrate?: number }> = data.audioStreams ?? [];
      const sorted = streams
        .filter((s) => s.url && (s.mimeType?.includes('audio/mp4') || s.mimeType?.includes('audio/webm')))
        .sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0));
      if (sorted[0]?.url) {
        return { url: sorted[0].url, duration: Number(data.duration) || 0 };
      }
    } catch {
      continue;
    }
  }
  return null;
}

async function getStreamFromInvidious(videoId: string): Promise<{ url: string; duration: number } | null> {
  for (const base of INVIDIOUS_INSTANCES) {
    try {
      const res = await fetchWithTimeout(`${base}/api/v1/videos/${encodeURIComponent(videoId)}`);
      if (!res.ok) continue;
      const data = await res.json();
      const formats: Array<{ url?: string; type?: string; bitrate?: string }> = data.adaptiveFormats ?? [];
      const sorted = formats
        .filter((f) => f.url && f.type?.startsWith('audio/'))
        .sort((a, b) => Number(b.bitrate ?? 0) - Number(a.bitrate ?? 0));
      if (sorted[0]?.url) {
        return { url: sorted[0].url, duration: Number(data.lengthSeconds) || 0 };
      }
    } catch {
      continue;
    }
  }
  return null;
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const artist = searchParams.get('artist') ?? '';
  const title = searchParams.get('title') ?? '';
  const album = searchParams.get('album') ?? undefined;
  const durationSec = Number(searchParams.get('duration') ?? 0) || undefined;
  let videoId = searchParams.get('ytId') || null;

  if (!videoId && (artist || title)) {
    const resolved = await resolveOfficialFullTrack({
      artist,
      title,
      album,
      durationSec,
    });
    videoId = resolved.youtubeId;
  }

  if (!videoId) {
    return NextResponse.json({ error: 'Track not found' }, { status: 404 });
  }

  const stream = (await getStreamFromPiped(videoId)) ?? (await getStreamFromInvidious(videoId));
  if (!stream?.url) {
    return NextResponse.json({ error: 'Audio stream unavailable', videoId }, { status: 502 });
  }

  return NextResponse.json({
    url: stream.url,
    duration: stream.duration,
    videoId,
  });
}
