import { test } from 'node:test';
import assert from 'node:assert/strict';
import { masterFor } from '../src/lib/masters.ts';
import { encodeSession, decodeSession } from '../src/lib/queue-session.ts';
const track = {
  id: 'dz_123',
  title: 'Test',
  artist: 'Test',
  duration: 222,
  isrc: 'USABC2300001',
  artwork: 'https://test.invalid/cover?secret',
  directAudioUrl: 'https://test.invalid/music?secret',
  youtubeId: 'video',
};
const queue = [track, { ...track, id: 'it_256' }];
const session = {
  queue,
  index: 1,
  currentTime: 51,
  volume: 0.4,
  repeat: 'all',
  shuffle: true,
  shuffleOrder: [1, 0],
  playing: true,
};
test('queue resumes only on demand and strips signed links', () => {
  const text = encodeSession(session);
  assert.doesNotMatch(text, /secret|directAudioUrl|video|playing/);
  const s = decodeSession(text);
  assert.equal(s.playing, false);
  assert.equal(s.currentTime, 51);
  assert.equal(s.index, 1);
  assert.equal(s.volume, 0.4);
  assert.equal(s.shufflePos, 0);
  assert.equal(s.repeat, 'all');
});
test('bounded queue, active track and shuffle preserved', () => {
  const first = Array.from({ length: 400 }, (_, i) => ({ ...track, id: 'dz_' + i }));
  const s = decodeSession(
    encodeSession({ ...session, queue: first, index: 338, shuffleOrder: first.map((_, i) => i).reverse() }),
  );
  assert.equal(s.queue.length, 250);
  assert.equal(s.queue[s.index].id, 'dz_338');
  assert.equal(s.shuffleOrder[s.shufflePos], s.index);
});
test('discard corrupt state and skip seek on live or completed tracks', () => {
  for (const raw of ['{', 'null', '[]', JSON.stringify({ ...session, index: 9 })])
    assert.equal(decodeSession(raw), null);
  assert.equal(decodeSession(encodeSession({ ...session, currentTime: 222 })).currentTime, 0);
  assert.equal(
    decodeSession(encodeSession({ ...session, queue: [track, { ...track, isLive: true }] })).currentTime,
    0,
  );
  assert.equal(decodeSession(JSON.stringify({ ...session, shuffleOrder: [0, 0] })).shuffle, false);
});
test('authorized masters require exact ID, studio flag, duration and ISRC when configured', () => {
  const row = {
    url: 'https://audio.example.org/a.mp3',
    backup: 'https://backup.example.org/a.mp3',
    duration: 222,
    isrc: track.isrc,
    studio: true,
  };
  const match = (patch) => masterFor(track, JSON.stringify({ dz_123: { ...row, ...patch } }));
  assert.deepEqual(match({}), { primary: row.url, backup: row.backup, downloadable: false });
  assert.equal(masterFor(track, JSON.stringify({ it_123: row })), null);
  for (const bad of [
    { studio: false },
    { isrc: 'USABC2300002' },
    { duration: 30 },
    { duration: 231 },
    { url: 'http://audio.example.org/song.mp3' },
    { url: row.url + '?token=abc' },
  ])
    assert.equal(match(bad), null);
});
