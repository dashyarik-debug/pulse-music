import { NextRequest, NextResponse } from 'next/server';

async function searchOfficialYouTubeApi(query: string): Promise<string | null> {
  const apiKey = process.env.YOUTUBE_API_KEY;
  if (!apiKey) return null;

  try {
    const url = `https://googleapis.com{encodeURIComponent(
      query
    )}&key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return null;
    const data = await res.json();
    const firstId = data?.items?.at(0)?.id?.videoId;
    return typeof firstId === 'string' && firstId.length === 11 ? firstId : null;
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const artist = (searchParams.get('artist') ?? '').trim();
  const title = (searchParams.get('title') ?? '').trim();

  if (!artist && !title) {
    return NextResponse.json({ youtubeId: null, source: 'missing_params' });
  }

  const query = `${artist} - ${title} official audio`.trim();
  const youtubeId = await searchOfficialYouTubeApi(query);

  return NextResponse.json({
    youtubeId: youtubeId ?? null,
    directAudioUrl: null,
    source: youtubeId ? 'youtube_v3' : process.env.YOUTUBE_API_KEY ? 'not_found' : 'no_api_key',
  });
}
