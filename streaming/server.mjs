import http from 'node:http';
import { createReadStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pipeline } from 'node:stream/promises';
import { fitsDuration, isAlternate, stripEditionSuffix, studioScore } from '../src/lib/studio.ts';
import { byteRange } from './range.mjs';

const run = promisify(execFile);
const token = process.env.STREAM_API_TOKEN;
if (!token) throw new Error('Set STREAM_API_TOKEN');
const idPattern = /^[\w-]{11}$/;
const cache = new Map(),
  pending = new Map();
const yt = [
  '--ignore-config',
  '--no-playlist',
  '--no-warnings',
  '--extractor-retries',
  '1',
  '--js-runtimes',
  'node',
  '--retries',
  '1',
  '--socket-timeout',
  '6',
];
function failureKind(error) {
  const message = String(error.stderr || '');
  if (/sign in|not a bot|login required|private video/i.test(message)) return 'source-auth-required';
  if (/403|429|blocked|unavailable in your country/i.test(message)) return 'source-restricted';
  if (/format is not available|no video formats/i.test(message)) return 'format-unavailable';
  if (/timed out|timeout/i.test(message) || error.killed) return 'timeout';
  if (['version', 'duration'].includes(error.message)) return error.message;
  if (error instanceof SyntaxError) return 'metadata';
  return 'processing';
}
const execute = async (name, args, timeout) =>
  (await run(name, args, { timeout, maxBuffer: 6 * 1024 * 1024, killSignal: 'SIGKILL' })).stdout;
const rank = (song, video) =>
  studioScore(song, video.title || '', video.channel || video.uploader || '', Number(video.duration));
async function search(song) {
  const title = stripEditionSuffix(song.title);
  for (const query of [song.artist + ' ' + title + ' official audio', song.artist + ' - Topic ' + title]) {
    const raw = await execute(
      'yt-dlp',
      [...yt, '--flat-playlist', '-J', '--', 'ytsearch10:' + query],
      10500,
    ).catch(() => null);
    if (!raw) continue;
    const matches = (JSON.parse(raw).entries || []).filter(
      (v) => v && idPattern.test(v.id) && !v.is_live && rank(song, v) >= 0,
    );
    if (matches.length) return matches.sort((a, b) => rank(song, b) - rank(song, a)).map((v) => v.id);
  }
  return [];
}
// Limit repeat work for the same recording when the source explicitly requires sign-in.
const restricted = new Map();
async function produce(song, videoId) {
  let denied = false;
  const choices = videoId ? [videoId] : await search(song);
  for (const id of choices.slice(0, 2)) {
    const dir = await mkdtemp(join(tmpdir(), 'pulse-'));
    const input = join(dir, 'input'),
      file = join(dir, 'audio.m4a');
    try {
      const raw = await execute(
        'yt-dlp',
        [
          ...yt,
          '--max-filesize',
          '36M',
          '-f',
          'bestaudio[ext=m4a]/bestaudio/best[height<=360][acodec!=none]',
          '--match-filter',
          '!is_live & duration > 35 & duration < 1801',
          '-o',
          input,
          '--print',
          'after_move:%(.{title,channel,uploader,duration,acodec})j',
          '--',
          'https://www.youtube.com/watch?v=' + id,
        ],
        22500,
      );
      const data = JSON.parse(raw.trim());
      const artist = data.channel || data.uploader || '';
      if (isAlternate(data.title, artist) || (song.artist && song.title && rank(song, data) < 0))
        throw new Error('version');
      await execute(
        'ffmpeg',
        [
          '-v',
          'error',
          '-nostdin',
          '-i',
          input,
          '-vn',
          '-map',
          '0:a:0',
          '-c:a',
          ...(/^mp4a\.40\.2$/.test(data.acodec) ? ['copy'] : ['aac', '-b:a', '160k']),
          '-movflags',
          '+faststart',
          file,
        ],
        20000,
      );
      const seconds = Number(
        await execute(
          'ffprobe',
          ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file],
          4000,
        ),
      );
      if (
        !fitsDuration(seconds, song.duration || Number(data.duration)) ||
        !fitsDuration(seconds, Number(data.duration))
      )
        throw new Error('duration');
      await rm(input, { force: true });
      const { size } = await stat(file);
      return {
        id,
        file,
        dir,
        size,
        seconds,
        artist,
        title: data.title,
        expires: Date.now() + 3600000,
        users: 0,
      };
    } catch (error) {
      const kind = failureKind(error);
      if (kind === 'source-auth-required' || kind === 'source-restricted') denied = true;
      console.warn('Media unavailable', kind);
      await rm(dir, { recursive: true, force: true });
    }
  }
  if (denied) throw new Error('restricted');
  return null;
}
function prune() {
  for (const [key, until] of restricted) if (until <= Date.now()) restricted.delete(key);
  let total = Array.from(cache.values()).reduce((size, x) => size + x.size, 0);
  for (const [key, item] of cache) {
    if (item.users || (item.expires > Date.now() && total < 240 * 1024 * 1024 && cache.size <= 32)) continue;
    total -= item.size;
    cache.delete(key);
    void rm(item.dir, { recursive: true, force: true }).catch(() => {});
  }
}
setInterval(prune, 60000).unref();
async function serve(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const end = (status) => {
    res.writeHead(status);
    res.end();
  };
  if (url.pathname === '/health') return res.end('ok');
  if (req.headers.authorization !== 'Bearer ' + token) return end(401);
  if (url.pathname !== '/stream' || !['GET', 'HEAD'].includes(req.method)) return end(404);
  const p = url.searchParams;
  const song = {
    artist: (p.get('artist') || '').trim(),
    title: (p.get('title') || '').trim(),
    duration: Number(p.get('duration') || 0),
  };
  const videoId = p.get('video') || '';
  if (videoId && !idPattern.test(videoId)) return end(400);
  if (!videoId && (!song.artist || !song.title || !song.duration)) return end(400);
  if (
    song.artist.length > 200 ||
    song.title.length > 250 ||
    isAlternate(song.title, song.artist) ||
    !Number.isFinite(song.duration) ||
    (song.duration && (song.duration <= 35 || song.duration > 1800))
  )
    return end(422);
  const key = JSON.stringify([song, videoId]);
  if (restricted.get(key) > Date.now()) return end(424);
  let item = cache.get(key);
  if (!item) {
    if (!pending.has(key)) {
      if (pending.size >= 2) return end(503);
      pending.set(
        key,
        produce(song, videoId)
          .then((result) => {
            if (result) cache.set(key, result);
            return result;
          })
          .catch((error) => {
            if (error.message !== 'restricted') throw error;
            if (restricted.size >= 256) restricted.delete(restricted.keys().next().value);
            restricted.set(key, Date.now() + 90000);
            return null;
          })
          .finally(() => pending.delete(key)),
      );
    }
    item = await pending.get(key);
  }
  if (!item) return end(restricted.has(key) ? 424 : 404);
  if (res.destroyed) return;
  const range = byteRange(req.headers.range, item.size);
  res.setHeader('Accept-Ranges', 'bytes');
  if (!range) {
    res.setHeader('Content-Range', 'bytes */' + item.size);
    return end(416);
  }
  const { start, end: last, status } = range;
  if (status === 206) res.setHeader('Content-Range', `bytes ${start}-${last}/${item.size}`);
  res.writeHead(status, {
    'Content-Type': 'audio/mp4',
    'Content-Length': last - start + 1,
    'X-Youtube-Id': item.id,
    'X-Duration': item.seconds,
    'X-Title': encodeURIComponent(item.title),
    'X-Artist': encodeURIComponent(item.artist),
    'Cache-Control': 'private, no-store',
  });
  if (req.method === 'HEAD') return res.end();
  item.users++;
  try {
    await pipeline(createReadStream(item.file, { start, end: last }), res);
  } finally {
    item.users--;
    prune();
  }
}
http
  .createServer((req, res) => {
    serve(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
  })
  .listen(Number(process.env.PORT) || 10000, '0.0.0.0');
