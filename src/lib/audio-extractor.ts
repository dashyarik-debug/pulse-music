import 'server-only';
import { fitsDuration } from './studio';
import { extractYoutubeVideoId, parseYoutubeTrackMeta, toSsYoutubeUrl } from './ss-youtube';

export function renderBase() {
  const base = process.env.STREAM_API_URL?.trim();
  if (!base) return null;
  try {
    const url = new URL(base);
    return url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))
      ? url.origin
      : null;
  } catch {
    return null;
  }
}
export async function renderAudio(
  params: URLSearchParams,
  range: string | null,
  warm = false,
  signal?: AbortSignal,
) {
  const base = renderBase();
  const token = process.env.STREAM_API_TOKEN;
  if (!base || !token) return new Response(null, { status: 503 });
  const stop = Date.now() + 80000;
  for (let i = 0; i < 2; i++) {
    const timer = new AbortController();
    const timeout = setTimeout(() => timer.abort(), Math.max(1, stop - Date.now()));
    try {
      const res = await fetch(base + '/stream?' + params, {
        cache: 'no-store',
        method: warm ? 'HEAD' : 'GET',
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timer.signal]) : timer.signal,
        headers: { Authorization: 'Bearer ' + token, ...(range && !warm ? { Range: range } : {}) },
      });
      if (res.status === 416) return res;
      if (
        res.ok &&
        res.headers.get('content-type')?.startsWith('audio/') &&
        fitsDuration(Number(res.headers.get('x-duration')), Number(params.get('duration') || 0)) &&
        (!range || warm || res.status === 206)
      )
        return res;
      await res.body?.cancel();
      if (res.status === 400 || res.status === 401 || res.status === 422 || res.status === 424 || i === 1)
        return new Response(null, { status: res.ok ? 502 : res.status });
    } catch {
      if (signal?.aborted || Date.now() >= stop || i === 1) break;
    } finally {
      clearTimeout(timeout);
    }
    await new Promise((resolve) => setTimeout(resolve, 750));
  }
  return new Response(null, { status: 504 });
}
export async function extractFullTrackViaSsYoutube(input: string) {
  const videoId = extractYoutubeVideoId(input);
  if (!videoId) return null;
  const res = await renderAudio(new URLSearchParams({ video: videoId }), null);
  if (!res.ok) return null;
  return {
    videoId,
    ssUrl: toSsYoutubeUrl(videoId),
    buffer: Buffer.from(await res.arrayBuffer()),
    ...parseYoutubeTrackMeta(
      decodeURIComponent(res.headers.get('x-title') || ''),
      decodeURIComponent(res.headers.get('x-artist') || ''),
    ),
    duration: Math.round(Number(res.headers.get('x-duration'))),
    artworkUrl: 'https://i.ytimg.com/vi/' + videoId + '/hqdefault.jpg',
  };
}
