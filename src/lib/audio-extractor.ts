import 'server-only';
import { mkdir, readdir, rename, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { AUDIUS_HOSTS } from './audius';
import { isCoverOrBootleg, resolveDirectFullAudioForStream, resolveOfficialFullTrack } from './catalog';
import { extractYoutubeVideoId, parseYoutubeTrackMeta, toSsYoutubeUrl } from './ss-youtube';

const CACHE_DIR = '/tmp/pulse-audio-cache';
const MAX_CACHED_FILES = 60;

const VISIONOS_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';

export type CachedAudioFile = {
  filePath: string;
  mimeType: string;
  size: number;
  ext: 'm4a' | 'mp3';
  videoId?: string;
  ssUrl?: string;
  source?: 'youtube' | 'soundcloud' | 'freetouse' | 'internet_archive' | 'audius' | 'direct';
};

type ExtractedYoutubeM4a = {
  buffer: Buffer;
  rawTitle?: string;
  rawAuthor?: string;
  durationSeconds?: number;
  artworkUrl?: string;
};

const inFlight = new Map<string, Promise<CachedAudioFile | null>>();

type BoxRef = { type: string; offset: number; size: number; body: number; end: number };

function listChildren(buf: Buffer, start: number, end: number): BoxRef[] {
  const out: BoxRef[] = [];
  let pos = start;
  while (pos + 8 <= end) {
    const sz = buf.readUInt32BE(pos);
    if (sz < 8 || pos + sz > end) break;
    const type = buf.toString('ascii', pos + 4, pos + 8);
    out.push({ type, offset: pos, size: sz, body: pos + 8, end: pos + sz });
    pos += sz;
  }
  return out;
}

function findChild(buf: Buffer, start: number, end: number, targetType: string): BoxRef | null {
  let pos = start;
  while (pos + 8 <= end) {
    const sz = buf.readUInt32BE(pos);
    if (sz < 8 || pos + sz > end) break;
    const type = buf.toString('ascii', pos + 4, pos + 8);
    if (type === targetType) return { type, offset: pos, size: sz, body: pos + 8, end: pos + sz };
    pos += sz;
  }
  return null;
}

function makeBox(type: string, payloads: Buffer[]): Buffer {
  let bodyLen = 0;
  for (const p of payloads) bodyLen += p.length;
  const out = Buffer.allocUnsafe(8 + bodyLen);
  out.writeUInt32BE(8 + bodyLen, 0);
  out.write(type, 4, 4, 'ascii');
  let offset = 8;
  for (const p of payloads) {
    p.copy(out, offset);
    offset += p.length;
  }
  return out;
}

export function remuxFmp4ToStandardM4a(input: Buffer): Buffer {
  const top = listChildren(input, 0, input.length);
  const moov = top.find((b) => b.type === 'moov');
  const moofs = top.filter((b) => b.type === 'moof');
  if (!moov || moofs.length === 0) return input;

  let trexDefDuration = 1024;
  let trexDefSize = 0;
  const mvex = findChild(input, moov.body, moov.end, 'mvex');
  if (mvex) {
    const trex = findChild(input, mvex.body, mvex.end, 'trex');
    if (trex && trex.size >= 32) {
      trexDefDuration = input.readUInt32BE(trex.body + 12) || 1024;
      trexDefSize = input.readUInt32BE(trex.body + 16) || 0;
    }
  }

  const sampleDurations: number[] = [];
  const sampleSizes: number[] = [];
  const mdatChunks: Buffer[] = [];

  for (const moof of moofs) {
    const traf = findChild(input, moof.body, moof.end, 'traf');
    if (!traf) continue;

    let defDuration = trexDefDuration;
    let defSize = trexDefSize;
    let baseDataOffset = moof.offset;

    const tfhd = findChild(input, traf.body, traf.end, 'tfhd');
    if (tfhd && tfhd.size >= 16) {
      const flags = input.readUInt32BE(tfhd.body) & 0xffffff;
      let p = tfhd.body + 8;
      if (flags & 0x000001 && p + 8 <= tfhd.end) {
        baseDataOffset = Number(input.readBigUInt64BE(p));
        p += 8;
      }
      if (flags & 0x000002) p += 4;
      if (flags & 0x000008 && p + 4 <= tfhd.end) {
        defDuration = input.readUInt32BE(p);
        p += 4;
      }
      if (flags & 0x000010 && p + 4 <= tfhd.end) {
        defSize = input.readUInt32BE(p);
        p += 4;
      }
      if (flags & 0x000020) p += 4;
    }

    const trun = findChild(input, traf.body, traf.end, 'trun');
    if (!trun || trun.size < 16) continue;
    const trunFlags = input.readUInt32BE(trun.body) & 0xffffff;
    const sampleCount = input.readUInt32BE(trun.body + 4);
    let p = trun.body + 8;
    let dataOffset = 0;
    let hasDataOffset = false;
    if (trunFlags & 0x000001 && p + 4 <= trun.end) {
      dataOffset = input.readInt32BE(p);
      hasDataOffset = true;
      p += 4;
    }
    if (trunFlags & 0x000004) p += 4;

    let chunkByteLen = 0;
    for (let s = 0; s < sampleCount; s++) {
      let dur = defDuration;
      let sz = defSize;
      if (trunFlags & 0x000100 && p + 4 <= trun.end) {
        dur = input.readUInt32BE(p);
        p += 4;
      }
      if (trunFlags & 0x000200 && p + 4 <= trun.end) {
        sz = input.readUInt32BE(p);
        p += 4;
      }
      if (trunFlags & 0x000400) p += 4;
      if (trunFlags & 0x000800) p += 4;
      sampleDurations.push(dur);
      sampleSizes.push(sz);
      chunkByteLen += sz;
    }

    const payloadStart = hasDataOffset ? baseDataOffset + dataOffset : moof.end + 8;
    if (payloadStart >= 0 && payloadStart + chunkByteLen <= input.length) {
      mdatChunks.push(Buffer.from(input.subarray(payloadStart, payloadStart + chunkByteLen)));
    }
  }

  if (sampleSizes.length === 0 || mdatChunks.length === 0) return input;

  let totalMediaDuration = 0;
  for (const d of sampleDurations) totalMediaDuration += d;
  const totalSamples = sampleSizes.length;

  const trak = findChild(input, moov.body, moov.end, 'trak');
  const mdia = trak ? findChild(input, trak.body, trak.end, 'mdia') : null;
  const minf = mdia ? findChild(input, mdia.body, mdia.end, 'minf') : null;
  const stbl = minf ? findChild(input, minf.body, minf.end, 'stbl') : null;
  const stsd = stbl ? findChild(input, stbl.body, stbl.end, 'stsd') : null;
  const mdhd = mdia ? findChild(input, mdia.body, mdia.end, 'mdhd') : null;
  const mvhd = findChild(input, moov.body, moov.end, 'mvhd');
  if (!trak || !mdia || !minf || !stbl || !stsd || !mdhd || !mvhd) return input;

  const mdhdVer = input.readUInt8(mdhd.body);
  const mediaTimescale = mdhdVer === 1 ? input.readUInt32BE(mdhd.body + 20) : input.readUInt32BE(mdhd.body + 12);
  const mvhdVer = input.readUInt8(mvhd.body);
  const movieTimescale = mvhdVer === 1 ? input.readUInt32BE(mvhd.body + 20) : input.readUInt32BE(mvhd.body + 12);
  const movieDuration = Math.round((totalMediaDuration / (mediaTimescale || 44100)) * (movieTimescale || 1000));

  const rle: Array<[number, number]> = [];
  for (const d of sampleDurations) {
    const last = rle[rle.length - 1];
    if (last && last[1] === d) last[0]++;
    else rle.push([1, d]);
  }
  const sttsBody = Buffer.alloc(8 + rle.length * 8);
  sttsBody.writeUInt32BE(rle.length, 4);
  for (let i = 0; i < rle.length; i++) {
    sttsBody.writeUInt32BE(rle[i][0], 8 + i * 8);
    sttsBody.writeUInt32BE(rle[i][1], 12 + i * 8);
  }
  const sttsBox = makeBox('stts', [sttsBody]);

  const stscBody = Buffer.alloc(20);
  stscBody.writeUInt32BE(1, 4);
  stscBody.writeUInt32BE(1, 8);
  stscBody.writeUInt32BE(totalSamples, 12);
  stscBody.writeUInt32BE(1, 16);
  const stscBox = makeBox('stsc', [stscBody]);

  const stszBody = Buffer.alloc(12 + totalSamples * 4);
  stszBody.writeUInt32BE(0, 4);
  stszBody.writeUInt32BE(totalSamples, 8);
  for (let i = 0; i < totalSamples; i++) {
    stszBody.writeUInt32BE(sampleSizes[i], 12 + i * 4);
  }
  const stszBox = makeBox('stsz', [stszBody]);

  const stcoBody = Buffer.alloc(12);
  stcoBody.writeUInt32BE(1, 4);
  stcoBody.writeUInt32BE(0, 8);
  const stcoBox = makeBox('stco', [stcoBody]);

  const stsdBox = Buffer.from(input.subarray(stsd.offset, stsd.end));
  const newStbl = makeBox('stbl', [stsdBox, sttsBox, stscBox, stszBox, stcoBox]);

  const minfChildren: Buffer[] = listChildren(input, minf.body, minf.end)
    .filter((c) => c.type !== 'stbl')
    .map((c) => Buffer.from(input.subarray(c.offset, c.end)));
  minfChildren.push(newStbl);
  const newMinf = makeBox('minf', minfChildren);

  const mdhdBuf = Buffer.from(input.subarray(mdhd.offset, mdhd.end));
  if (mdhdVer === 1) mdhdBuf.writeBigUInt64BE(BigInt(totalMediaDuration), 8 + 24);
  else mdhdBuf.writeUInt32BE(totalMediaDuration, 8 + 16);

  const mdiaChildren = listChildren(input, mdia.body, mdia.end).map((c) => {
    if (c.type === 'mdhd') return mdhdBuf;
    if (c.type === 'minf') return newMinf;
    return Buffer.from(input.subarray(c.offset, c.end));
  });
  const newMdia = makeBox('mdia', mdiaChildren);

  const tkhd = findChild(input, trak.body, trak.end, 'tkhd');
  const trakChildren: Buffer[] = [];
  if (tkhd) {
    const tkhdBuf = Buffer.from(input.subarray(tkhd.offset, tkhd.end));
    const tkhdVer = tkhdBuf.readUInt8(8);
    if (tkhdVer === 1) tkhdBuf.writeBigUInt64BE(BigInt(movieDuration), 8 + 28);
    else tkhdBuf.writeUInt32BE(movieDuration, 8 + 20);
    trakChildren.push(tkhdBuf);
  }
  trakChildren.push(newMdia);
  const newTrak = makeBox('trak', trakChildren);

  const mvhdBuf = Buffer.from(input.subarray(mvhd.offset, mvhd.end));
  if (mvhdVer === 1) mvhdBuf.writeBigUInt64BE(BigInt(movieDuration), 8 + 24);
  else mvhdBuf.writeUInt32BE(movieDuration, 8 + 16);

  const newMoov = makeBox('moov', [mvhdBuf, newTrak]);

  const ftypBody = Buffer.alloc(24);
  ftypBody.write('M4A ', 0, 4, 'ascii');
  ftypBody.writeUInt32BE(0, 4);
  ftypBody.write('M4A ', 8, 4, 'ascii');
  ftypBody.write('mp42', 12, 4, 'ascii');
  ftypBody.write('isom', 16, 4, 'ascii');
  ftypBody.writeUInt32BE(0, 20);
  const newFtyp = makeBox('ftyp', [ftypBody]);

  const mdatPayloadOffset = newFtyp.length + newMoov.length + 8;
  const moovTrak = findChild(newMoov, 8, newMoov.length, 'trak');
  const moovMdia = moovTrak ? findChild(newMoov, moovTrak.body, moovTrak.end, 'mdia') : null;
  const moovMinf = moovMdia ? findChild(newMoov, moovMdia.body, moovMdia.end, 'minf') : null;
  const moovStbl = moovMinf ? findChild(newMoov, moovMinf.body, moovMinf.end, 'stbl') : null;
