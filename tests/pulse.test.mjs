import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fitsDuration, isAlternate, studioScore } from '../src/lib/studio.ts';
import { byteRange } from '../streaming/range.mjs';
import { usePlayer } from '../src/store/app.ts';
const aic = { artist: 'Alice in Chains', title: 'Nutshell', duration: 256 };
const nbhd = { artist: 'The Neighbourhood', title: 'Hula Girl', duration: 245 };
test('Official audio outranks incorrect artists and live versions', () => {
  assert.ok(studioScore(aic, 'Alice In Chains - Nutshell (Official Audio)', 'Alice In Chains', 261) > 0);
  assert.equal(studioScore(aic, 'Nutshell', 'Alice In Chains Covers', 256), -1);
  assert.equal(studioScore(aic, 'Nutshell', 'Not Alice In Chains', 256), -1);
  assert.equal(studioScore(aic, 'Nutshell (Live)', 'Alice In Chains - Topic', 256), -1);
  assert.equal(studioScore(aic, 'Nutshell II', 'Alice In Chains - Topic', 256), -1);
});
test('ultraSOUND • reject long clip, accept duration-matched lyric video', () => {
  assert.ok(studioScore(nbhd, 'The Neighbourhood - Hula Girl (Official Lyric Video)', nbhd.artist, 245) > 0);
  assert.equal(
    studioScore(nbhd, 'The Neighbourhood - Hula Girl (Official Music Video)', nbhd.artist, 310),
    -1,
  );
  assert.ok(studioScore(nbhd, 'Hula Girl', nbhd.artist + ' - Topic', 245) > 100);
});
test('reject alternates, including markers in Cyrillic', () => {
  for (const marker of [
    'Live',
    'live at Reading',
    'кавер',
    'ремикс',
    'cover',
    'кавер-версия',
    'slowed + reverb',
    'Radio Edit',
    'sped up',
    'tribute',
    'концерт',
    'Demo',
    'Remix',
    'preview',
    'unplugged',
    'acoustic',
    '8D',
    'instrumental',
  ]) {
    assert.equal(isAlternate('Nutshell (' + marker + ')'), true, marker);
  }
  assert.equal(isAlternate('Would? (2022 Remaster)', 'Alive'), false);
});
test('reject truncated, preview and invalid lengths', () => {
  for (const duration of [NaN, Infinity, -5, 0, 30, 138, 260])
    assert.equal(fitsDuration(duration, 245), false);
  assert.ok(fitsDuration(244.98, 245));
});
test('Range handles Safari probe, suffix, open end and 416', () => {
  assert.deepEqual(byteRange(null, 100), { start: 0, end: 99, status: 200 });
  assert.deepEqual(byteRange('bytes=0-1', 100), { start: 0, end: 1, status: 206 });
  assert.deepEqual(byteRange('bytes=-8', 100), { start: 92, end: 99, status: 206 });
  assert.deepEqual(byteRange('bytes=80-', 100), { start: 80, end: 99, status: 206 });
  for (const header of ['bytes=-', 'bytes=8-5', 'bytes=100-', 'bytes=0-1,5-9', 'bytes=-0'])
    assert.equal(byteRange(header, 100), null);
});
const state = usePlayer.getState;
test('end of single song, repeat and bounded seek', () => {
  state().playTrack({ ...aic, id: 'dz_1' });
  state().seek(600);
  assert.equal(state().pendingSeek, 256);
  state().next({ auto: true });
  assert.equal(state().playing, false);
  state().cycleRepeat();
  state().next({ auto: true });
  assert.equal(state().playing, true);
  state().cycleRepeat();
  state().cycleRepeat();
  state().stop();
});
test('shuffle visits each queue entry exactly once', () => {
  const queue = Array.from({ length: 10 }, (_, i) => ({ ...nbhd, id: 'it_' + i }));
  state().playTracks(queue, 0, { shuffle: true });
  const visited = new Set();
  for (let n = 0; n < 10; n++) {
    visited.add(state().index);
    state().next({ auto: true });
  }
  assert.equal(visited.size, 10);
  assert.equal(state().playing, false);
  state().stop();
});
test('manifest and Apple icons exist with the declared pixel sizes', () => {
  const data = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'));
  assert.equal(data.display, 'standalone');
  assert.equal(data.start_url, '/');
  for (const icon of [...data.icons, { src: '/icons/apple-touch-icon.png', sizes: '180x180' }]) {
    const png = readFileSync('public' + icon.src);
    assert.equal(png.readUInt32BE(16) + 'x' + png.readUInt32BE(20), icon.sizes);
  }
});

import { openStream, canDownload } from '../src/lib/access.ts';
import { rememberStreams, audioSource } from '../src/lib/playback.ts';
test('do not assume streaming or download permission', () => {
  const t = {
    access: { stream: true, download: true },
    is_streamable: true,
    is_available: true,
    is_stream_gated: false,
  };
  assert.ok(openStream(t));
  assert.equal(canDownload(t), false);
  for (const props of [
    { access: {} },
    { stream_conditions: { price: 1 } },
    { is_unlisted: true },
    { is_stream_gated: true },
    { is_available: false },
    { remix_of: { tracks: [1] } },
  ])
    assert.equal(openStream({ ...t, ...props }), false);
});
test('ephemeral stream links have a stable public fallback and never override user files', () => {
  const t = { id: 'au_A123', source: 'audius' };
  rememberStreams({ au_A123: 'https://cdn.example/tracks/cidstream/a' });
  assert.equal(audioSource(t), 'https://cdn.example/tracks/cidstream/a');
  assert.equal(audioSource(t, true), 'https://api.audius.co/v1/tracks/A123/stream');
  assert.equal(
    audioSource({ id: 'it_3', directAudioUrl: 'https://music.example/audio.mp3' }),
    'https://music.example/audio.mp3',
  );
  assert.equal(audioSource({ id: 'it_4', youtubeId: '123456789ab' }), null);
});

import { databaseConnection } from '../src/db/connection.ts';
test('session pool preserves the encoded password and targets the original project over TLS', () => {
  const host = 'aws-1-eu-central-1.pooler.supabase.com';
  const direct = 'postgresql://postgres:a%23b%3Dc@db.abcdefghijklmnopqrst.supabase.co:5432/postgres?application_name=pulse';
  const result = new URL(databaseConnection(direct, host));
  assert.equal(result.hostname, host);
  assert.equal(result.username, 'postgres.abcdefghijklmnopqrst');
  assert.equal(result.password, new URL(direct).password);
  assert.equal(result.searchParams.get('sslmode'), 'verify-full');
  assert.equal(result.searchParams.get('sslrootcert'), 'certs/prod-ca-2021.crt');
  assert.equal(result.searchParams.get('application_name'), 'pulse');
  assert.equal(databaseConnection(direct), direct);
  assert.equal(databaseConnection(result.href, host), result.href);
  assert.throws(() => databaseConnection(direct, host + '.example'));
  assert.equal(databaseConnection('postgresql://localhost/music', host), 'postgresql://localhost/music');
});
test('pool user override is scoped to the same Supabase project', () => {
  const host = 'aws-1-eu-central-1.pooler.supabase.com';
  const direct = 'postgresql://local:fixture@db.abcdefghijklmnopqrst.supabase.co/db?user=legacy';
  const role = 'postgres.abcdefghijklmnopqrst';
  const url = new URL(databaseConnection(direct, host, role));
  assert.equal(url.username, role);
  assert.equal(url.pathname, '/postgres');
  assert.equal(url.searchParams.has('user'), false);
  assert.throws(() => databaseConnection(direct, host, 'postgres.aaaaaaaaaaaaaaaaaaaa'));
});
