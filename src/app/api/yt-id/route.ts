import { NextRequest, NextResponse } from 'next/server';

const YT_WATCH_REGEX = /(?:youtube\.com\/watch\?v=|youtu\.be\/|"videoId":")([a-zA-Z0-9_-]{11})/;

async function fetchTextTimeout(url: string, init?: RequestInit, ms = 4500): Promise<string | null> {
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, {
      ...init,
      signal: ctrl.signal,
      cache: 'no-store',
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(id);
  }
}

// 1. Поиск через Bing Videos (не блокирует IP Vercel, в HTML сразу лежат ссылки ://youtube.com...)
async function searchViaBingVideos(query: string): Promise<string | null> {
  const q = `site:://youtube.com ${query}`;
  const html = await fetchTextTimeout(
    `https://bing.com{encodeURIComponent(q)}&FORM=HDRSC4`,
    {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    },
    4500
  );
  if (!html) return null;
  const decoded = html.replace(/&amp;/g, '&').replace(/%3D/gi, '=').replace(/%2F/gi, '/').replace(/%3F/gi, '?');
  const match = decoded.match(YT_WATCH_REGEX);
  return match?.at(1) ?? null;
}

// 2. Поиск через Yahoo Video Search (резерв без блокировок IP)
async function searchViaYahooVideos(query: string): Promise<string | null> {
  const q = `site:://youtube.com ${query}`;
  const html = await fetchTextTimeout(
    `https://yahoo.com{encodeURIComponent(q)}`,
    {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      },
    },
    4500
  );
  if (!html) return null;
  const decoded = decodeURIComponent(html);
  const match = decoded.match(YT_WATCH_REGEX);
  return match?.at(1) ?? null;
}

// 3. YouTube InnerTube WEB_REMIX (YouTube Music API)
async function searchViaYtMusic(query: string): Promise<string | null> {
  const text = await fetchTextTimeout(
    'https://youtube.com',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Origin: 'https://youtube.com',
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'WEB_REMIX',
            clientVersion: '1.20240501.01.00',
            hl: 'en',
            gl: 'US',
          },
        },
        query,
      }),
    },
    4500
  );
  if (!text) return null;
  const match = text.match(/"videoId":"([a-zA-Z0-9_-]{11})"/);
  return match?.at(1) ?? null;
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const artist = (searchParams.get('artist') ?? '').trim();
  const title = (searchParams.get('title') ?? '').trim();

  if (!artist && !title) {
    return NextResponse.json({ youtubeId: null, source: 'missing_params' });
  }

  const query = `${artist} - ${title} official audio`.trim();

  const youtubeId =
    (await searchViaYtMusic(query)) ??
    (await searchViaBingVideos(`${artist} ${title}`)) ??
    (await searchViaYahooVideos(`${artist} ${title}`));

  return NextResponse.json({
    youtubeId: youtubeId ?? null,
    directAudioUrl: null,
    source: youtubeId ? 'resolved' : 'none',
  });
}
