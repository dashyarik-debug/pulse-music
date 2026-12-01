import { NextRequest, NextResponse } from 'next/server';
import { Innertube, UniversalCache } from 'youtubei.js';

let ytInstance: Innertube | null = null;

async function getInnertube(): Promise<Innertube> {
  if (!ytInstance) {
    ytInstance = await Innertube.create({
      cache: new UniversalCache(false),
      generate_session_locally: true,
    });
  }
  return ytInstance;
}

async function resolveAudioDirect(videoId: string): Promise<string | null> {
  try {
    const yt = await getInnertube();
    const info = await yt.getBasicInfo(videoId, { client: 'IOS' });
    const format = info.chooseFormat({ type: 'audio', quality: 'best' });
    if (format?.url) return format.url;
  } catch {
    // fallback to Android client
  }

  try {
    const yt = await getInnertube();
    const info = await yt.getBasicInfo(videoId, { client: 'ANDROID' });
    const format = info.chooseFormat({ type: 'audio', quality: 'best' });
    if (format?.url) return format.url;
  } catch {
    // ignore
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

  const streamUrl = await resolveAudioDirect(videoId);

  if (!streamUrl) {
    return NextResponse.json({ url: null, error: 'stream_not_resolved' }, { status: 502 });
  }

  return NextResponse.json({ url: streamUrl, youtubeId: videoId });
}
