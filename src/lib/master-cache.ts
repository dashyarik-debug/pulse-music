import 'server-only';

// Only explicitly approved static masters. No database or request-provided URLs.
const maxSize = 12 * 1024 * 1024;
type Entry = { bytes: Uint8Array<ArrayBuffer>; type: string; until: number };
const ready = new Map<string, Entry>();
const pending = new Map<string, Promise<Entry | null>>();
function cached(url: string) {
  const item = ready.get(url);
  if (!item) return;
  if (item.until > Date.now()) return item;
  ready.delete(url);
}
async function prepare(url: string) {
  const res = await fetch(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000) });
  const size = Number(res.headers.get('content-length'));
  const type = res.headers.get('content-type')?.split(';')[0] ?? '';
  if (
    res.status !== 200 ||
    !res.body ||
    !Number.isInteger(size) ||
    size < 1 ||
    size > maxSize ||
    !type.startsWith('audio/') ||
    /no-store|private/i.test(res.headers.get('cache-control') ?? '')
  ) {
    await res.body?.cancel();
    return null;
  }
  const bytes = new Uint8Array(size);
  const reader = res.body.getReader();
  let offset = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (offset + value.length > size) {
      await reader.cancel();
      return null;
    }
    bytes.set(value, offset);
    offset += value.length;
  }
  if (offset !== size) return null;
  if (ready.size >= 3) ready.delete(ready.keys().next().value!);
  const entry = { bytes, type, until: Date.now() + 600000 };
  ready.set(url, entry);
  return entry;
}
export function warmMaster(url: string) {
  const hit = cached(url);
  if (hit) return Promise.resolve(hit);
  const job = pending.get(url);
  if (job) return job;
  if (pending.size >= 2) return Promise.resolve(null);
  const task = prepare(url)
    .catch(() => null)
    .finally(() => pending.delete(url));
  pending.set(url, task);
  return task;
}

export function readMaster(url: string, range: string | null) {
  const item = cached(url);
  if (!item) return null;
  const { bytes, type } = item;
  const size = bytes.length;
  const match = range?.trim().match(/^bytes=(\d*)-(\d*)$/);
  const start = match && !match[1] ? Math.max(0, size - Number(match[2])) : Number(match?.[1] || 0);
  const end = match?.[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (range && (!match || start > end || start >= size))
    return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } });
  const headers = new Headers({
    'Content-Type': type,
    'Content-Length': String(end - start + 1),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-store',
    'X-Pulse-Source': 'licensed-cache',
  });
  if (range) headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
  let pos = start;
  return new Response(
    new ReadableStream({
      pull(controller) {
        if (pos > end) {
          controller.close();
          return;
        }
        const next = Math.min(pos + 65536, end + 1);
        controller.enqueue(bytes.slice(pos, next));
        pos = next;
      },
    }),
    { status: range ? 206 : 200, headers },
  );
}
