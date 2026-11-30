import { NextRequest, NextResponse } from 'next/server';
import { resolveOfficialFullTrack } from '@/lib/catalog';

const PIPED_INSTANCES = [
  'https://kavin.rocks',
  'https://adminforge.de',
  'https://private.coffee',
  'https://leptons.xyz',
  'https://garudalinux.org',
  'https://projectsegfau.lt',
];

const INVIDIOUS_INSTANCES = [
  'https://nadeko.net',
  'https://fdn.fr',
  'https://artemislena.eu',
  'https://nerdvpn.de',
  'https://datura.network',
];

async function fetchWithTimeout(url: string, timeoutMs = 5000) {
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

async function queryPipedInstance(base: string, videoId: string): Promise<{ url: string; duration: number }> {
  const res = await fetchWithTimeout(`${base}/streams/${encodeURIComponent(videoId)}`);
  if (!res.ok) throw new Error('Bad status');
  const data = await res.json();
  const streams: Array<{ url?: string; mimeType?: string; bitrate?: number }> = data.audioStreams ?? [];
  const sorted = streams
    .filter((s) => s.url && (s.mimeType?.includes('audio/mp4') || s.mimeType?.includes('audio/webm')))
    .sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0));
  const best = sorted[0];
  if (!best?.url) throw new Error('No audio stream');
  return { url: best.url, duration: Number(data.duration) || 0 };
}

async function queryInvidiousInstance(base: string, videoId: string): Promise<{ url: string; duration: number }> {
  const res = await fetchWithTimeout(`${base}/api/v1/videos/${encodeURIComponent(videoId)}`);
  if (!res.ok) throw new Error('Bad status');
  const data = await res.json();
  const formats: Array<{ url?: string; type?: string; bitrate?: string }> = data.adaptiveFormats ?? [];
  const sorted = formats
    .filter((f) => f.url && f.type?.startsWith('audio/'))
    .sort((a, b) => Number(b.bitrate ?? 0) - Number(a.bitrate ?? 0));
  const best = sorted[0];
  if (!best?.url) throw new Error('No audio format');
  return { url: best.url, duration: Number(data.lengthSeconds) || 0 };
}

async function getFastestStream(videoId: string): Promise<{ url: string; duration: number } | null> {
  const tasks = [
    ...PIPED_INSTANCES.map((base) => queryPipedInstance(base, videoId)),
    ...INVIDIOUS_INSTANCES.map((base) => queryInvidiousInstance(base, videoId)),
  ];
  try {
    return await Promise.any(tasks);
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const artist = searchParams.get('artist') ?? '';
  const title = searchParams.get('title') ?? '';
  let videoId = searchParams.get('ytId') || null;

  if (!videoId && (artist || title)) {
    const resolved = await resolveOfficialFullTrack({
      trackId: `${artist}-${title}`,
      artist,
      title,
    });
    videoId = resolved.youtubeId;
  }

  if (!videoId) {
    return NextResponse.json({ error: 'Track not found' }, { status: 404 });
  }

  const stream = await getFastestStream(videoId);
  if (!stream?.url) {
    return NextResponse.json({ error: 'Audio stream unavailable', videoId }, { status: 502 });
  }

  return NextResponse.json({
    url: stream.url,
    duration: stream.duration,
    videoId,
  });
}
