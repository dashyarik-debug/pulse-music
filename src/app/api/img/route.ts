import { NextRequest } from 'next/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Image tunnel: loads covers/thumbnails through OUR server so blocked CDNs
 *  (i.ytimg.com, googleusercontent, etc.) still display inside restricted regions. */
const ALLOWED_HOSTS = [
  'i.ytimg.com',
  'img.youtube.com',
  'yt3.ggpht.com',
  'lh3.googleusercontent.com',
  'e-cdns-images.dzcdn.net',
  'cdns-images.dzcdn.net',
  'api.deezer.com',
  'is1-ssl.mzstatic.com',
  'is2-ssl.mzstatic.com',
  'is3-ssl.mzstatic.com',
  'is4-ssl.mzstatic.com',
  'is5-ssl.mzstatic.com',
  'a1.mzstatic.com',
  'i1.sndcdn.com',
  'i.sndcdn.com',
  'c.saavncdn.com',
  'archive.org',
  'ia801504.us.archive.org',
];

function hostAllowed(host: string): boolean {
  const h = host.toLowerCase();
  if (ALLOWED_HOSTS.includes(h)) return true;
  return (
    h.endsWith('.ytimg.com') ||
    h.endsWith('.ggpht.com') ||
    h.endsWith('.googleusercontent.com') ||
    h.endsWith('.dzcdn.net') ||
    h.endsWith('.mzstatic.com') ||
    h.endsWith('.sndcdn.com') ||
    h.endsWith('.saavncdn.com') ||
    h.endsWith('.archive.org') ||
    h.endsWith('.audius.co') ||
    h.endsWith('.open-audio-validator.com') ||
    h.endsWith('.creatornode.audius.co')
  );
}

export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get('u');
  if (!raw) return new Response('Missing url', { status: 400 });

  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    return new Response('Bad url', { status: 400 });
  }

  if (target.protocol !== 'https:' && target.protocol !== 'http:') {
    return new Response('Bad protocol', { status: 400 });
  }
  if (!hostAllowed(target.hostname)) {
    return new Response('Host not allowed', { status: 403 });
  }

  try {
    const upstream = await fetch(target.toString(), {
      signal: AbortSignal.timeout(9000),
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36',
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      },
      redirect: 'follow',
    });

    if (!upstream.ok || !upstream.body) {
      return new Response('Upstream image unavailable', { status: upstream.status || 502 });
    }

    const ct = upstream.headers.get('content-type') ?? 'image/jpeg';
    if (!ct.startsWith('image/')) {
      return new Response('Not an image', { status: 415 });
    }

    const headers = new Headers({
      'Content-Type': ct,
      'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
    });
    const cl = upstream.headers.get('content-length');
    if (cl) headers.set('Content-Length', cl);

    return new Response(upstream.body, { status: 200, headers });
  } catch {
    return new Response('Image tunnel error', { status: 502 });
  }
}
