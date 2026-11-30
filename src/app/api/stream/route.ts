import 'server-only';
import type { NextRequest } from 'next/server';

const PIPED_INSTANCES = [
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.adminforge.de',
  'https://pipedapi.private.coffee',
  'https://api.piped.private.coffee',
  'https://pipedapi.reallyaweso.me',
];

const INVIDIOUS_INSTANCES = [
  'https://invidious.snopyta.org',
  'https://yewtu.be',
  'https://invidious.nerdvpn.de',
  'https://inv.nadeko.net',
  'https://invidious.f5.si',
];
async function fetchPipedStream(videoId: string): Promise<{ url: string; duration: number } | null> {
  const instances = [...PIPED_INSTANCES, ...INVIDIOUS_INSTANCES];
  for (const base of instances) {
    try {
      const abortCtrl = new AbortController();
      const timeoutId = setTimeout(() => abortCtrl.abort(), 4000);
      const res = await fetch(`${base}/api/v1/streams/${encodeURIComponent(videoId)}`, {
        method: 'GET',
        headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
        signal: abortCtrl.signal,
      });
      clearTimeout(timeoutId);
      if (!res.ok) continue;
      const data = (await res.json()) as {
        title?: string;
        uploaderName?: string;
        durationSeconds?: number;
        streams?: Array<{ type?: string; mimeType?: string; quality?: string; url?: string }>;
      };
      const dur = Math.round(data.durationSeconds ?? 0);
      const audioStream = data.streams?.find((s) => s.type === 'audio' && s.mimeType?.includes('audio/mp4')) ?? data.streams?.find((s) => s.type === 'audio');
      if (!audioStream?.url) continue;
      return { url: audioStream.url, duration: dur };
    } catch {
      continue;
    }
  }
  return null;
}

async function fetchInvidiousVideo(videoId: string): Promise<{ url: string; duration: number } | null> {
  const instances = [...INVIDIOUS_INSTANCES];
  for (const base of instances) {
    try {
      const abortCtrl = new AbortController();
      const timeoutId = setTimeout(() => abortCtrl.abort(), 4000);
      const res = await fetch(`${base}/api/v1/videos/${encodeURIComponent(videoId)}`, {
        method: 'GET',
        headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
        signal: abortCtrl.signal,
      });
      clearTimeout(timeoutId);
      if (!res.ok) continue;
      const data = (await res.json()) as {
        title?: string;
        author?: string;
        durationSeconds?: number;
        adaptiveFormats?: Array<{ type?: string; mimeType?: string; qualityLabel?: string; url?: string; audioOnly?: boolean }>;
        formatStreams?: Array<{ type?: string; mimeType?: string; qualityLabel?: string; url?: string; audioOnly?: boolean }>;
      };
      const dur = Math.round(data.durationSeconds ?? 0);
      const allFormats = [...(data.adaptiveFormats ?? []), ...(data.formatStreams ?? [])];
      const audioStream = allFormats.find((f) => f.audioOnly !== false && f.url && /audio/i.test(f.mimeType ?? '')) ?? allFormats.find((f) => f.url && /^audio\//i.test(f.mimeType ?? ''));
      if (!audioStream?.url) continue;
      return { url: audioStream.url, duration: dur };
    } catch {
      continue;
    }
  }
  return null; 

/** Resolve a full-length audio stream URL for a track using Piped/Invidious mirrors. */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const artist = searchParams.get('artist') ?? '';
  const title = searchParams.get('title') ?? '';
  const ytId = searchParams.get('ytId') ?? '';

  // If ytId is provided, use it directly as the video ID
  let videoId = ytId?.trim();
  if (!videoId && artist && title) {
    // Try to search for the video using Piped/Invidious
    const query = `${artist} ${title}`;
    // Try Piped search instances
    for (const base of PIPED_INSTANCES.slice(0, 2)) {
      try {
        const abortCtrl = new AbortController();
        const timeoutId = setTimeout(() => abortCtrl.abort(), 4000);
        const res = await fetch(`${base}/api/v1/search?q=${encodeURIComponent(query)}`, {
          method: 'GET',
          headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
          signal: abortCtrl.signal,
        });
        clearTimeout(timeoutId);
        if (!res.ok) continue;
        const data = (await res.json()) as { videos?: Array<{ videoId?: string; title?: string; uploaderName?: string; durationSeconds?: number }> };
        if (data.videos && data.videos.length > 0) {
          const vid = data.videos[0].videoId;
          if (vid) {
            const result = await fetchPipedStream(vid);
            if (result) return NextResponse.json({ url: result.url, duration: result.duration, videoId: vid });
          }
        }
      } catch {
        continue;
      }
    }
    // Try Invidious search instances
    for (const base of INVIDIOUS_INSTANCES.slice(0, 2)) {
      try {
        const abortCtrl = new AbortController();
        const timeoutId = setTimeout(() => abortCtrl.abort(), 4000);
        const res = await fetch(`${base}/api/v1/search?q=${encodeURIComponent(query)}`, {
          method: 'GET',
          headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
          signal: abortCtrl.signal,
        });
        clearTimeout(timeoutId);
        if (!res.ok) continue;
        const data = (await res.json()) as { body?: Array<{ id?: string; title?: string; author?: string; duration?: number }> };
        if (data.body && data.body.length > 0) {
          const vid = data.body[0]?.id;
          if (vid) {
            const result = await fetchInvidiousVideo(vid);
            if (result) return NextResponse.json({ url: result.url, duration: result.duration, videoId: vid });
          }
        }
      } catch {
        continue;
      }
    }
    return NextResponse.json({ error: 'Could not find video ID for artist/title' }, { status: 404 });
  }

  if (!videoId) {
    return NextResponse.json({ error: 'ytId or artist+title are required' }, { status: 400 });
  }

  // Try to get stream from Piped instances first
  const pipedResult = await fetchPipedStream(videoId);
  if (pipedResult) {
    return NextResponse.json({ url: pipedResult.url, duration: pipedResult.duration, videoId });
  }

  // Fall back to Invidious instances
  const invidiousResult = await fetchInvidiousVideo(videoId);
  if (invidiousResult) {
    return NextResponse.json({ url: invidiousResult.url, duration: invidiousResult.duration, videoId });
  }

  return NextResponse.json({ error: 'Could not find audio stream for video ID' }, { status: 404 });
}