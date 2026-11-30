import { NextRequest, NextResponse } from 'next/server';

const YT_ID_REGEX = /(?:v=|\/embed\/|youtu\.be\/|\/vi\/|"videoId":")([a-zA-Z0-9_-]{11})/;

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

// 1. YouTube InnerTube API (эмуляция мобильного клиента ANDROID — не блокируется как веб-скрапинг)
async function searchViaInnerTube(query: string): Promise<string | null> {
  const text = await fetchTextTimeout(
    'https://youtube.com',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'com.google.android.youtube/19.09.37 (Linux; U; Android 11) gzip',
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'ANDROID',
            clientVersion: '19.09.37',
            androidSdkVersion: 30,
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

// 2. Публичные Invidious / Piped API поиска
async function searchViaInvidious(query: string): Promise<string | null> {
  const endpoints = [
    `https://nadeko.net{encodeURIComponent(query)}&type=video`,
    `https://fdn.fr{encodeURIComponent(query)}&type=video`,
    `https://artemislena.eu{encodeURIComponent(query)}&type=video`,
    `https://kavin.rocks{encodeURIComponent(query)}&filter=music_songs`,
  ];

  for (const url of endpoints) {
    const text = await fetchTextTimeout(url, undefined, 3500);
    if (!text) continue;
    const match = text.match(YT_ID_REGEX);
    if (match?.at(1)) return match.at(1)!;
  }
  return null;
}

// 3. Поиск через DuckDuckGo Lite (не блокирует IP Vercel, находит официальные клипы/аудио на YouTube)
async function searchViaDuckDuckGo(query: string): Promise<string | null> {
  const q = `site:://youtube.com ${query}`;
  const html = await fetchTextTimeout(
    `https://duckduckgo.com{encodeURIComponent(q)}`,
    {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
    },
    4500
  );
  if (!html) return null;
  const decoded = decodeURIComponent(html);
  const match = decoded.match(/youtube\.com\/watch\?v=([a-zA-Z0-9_-]{11})/);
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
    (await searchViaInnerTube(query)) ??
    (await searchViaInvidious(`${artist} ${title}`)) ??
    (await searchViaDuckDuckGo(`${artist} ${title}`));

  return NextResponse.json({
    youtubeId: youtubeId ?? null,
    directAudioUrl: null,
    source: youtubeId ? 'resolved' : 'none',
  });
}
