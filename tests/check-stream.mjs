// Run after a production build. The fixture intercepts metadata in this child only.
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
const port = process.env.TEST_PORT || '3219';
const root = 'http://127.0.0.1:' + port;
const app = spawn(
  process.execPath,
  [
    '--import',
    './tests/mock-provider.mjs',
    'node_modules/next/dist/bin/next',
    'start',
    '-p',
    port,
    '-H',
    '127.0.0.1',
  ],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      PULSE_PUBLIC_MASTERS: JSON.stringify({
        it_24: { url: 'https://audio.example.org/test.wav', studio: true, duration: 48, cache: true },
        it_23: {
          url: 'https://audio.example.org/a.mp3',
          backup: 'https://backup.example.org/a.mp3',
          studio: true,
          duration: 217,
        },
      }),
      DATABASE_URL: '',
      STREAM_API_TOKEN: '',
      STREAM_API_URL: '',
    },
  },
);
try {
  for (let n = 0; n < 80; n++) {
    if (app.exitCode !== null) throw new Error('Next.js failed to start');
    if ((await fetch(root + '/manifest.webmanifest').catch(() => null))?.ok) break;
    await delay(250);
  }
  const get = (path) => fetch(root + path, { redirect: 'manual' });
  const feed = await (await get('/api/listen')).json();
  assert.deepEqual(
    feed.tracks.map((t) => t.id),
    ['au_A123', 'au_B123'],
  );
  assert.deepEqual(
    (await (await get('/api/listen?artist=Fixture')).json()).tracks.map((t) => t.id),
    ['au_A123', 'au_B123'],
  );
  assert.equal((await get('/api/listen?id=invalid')).status, 400);
  assert.deepEqual((await (await get('/api/listen?id=au_C123')).json()).tracks, []);
  const cached = '/api/stream/it_24?artist=Fixture&duration=48&title=Song';
  assert.equal((await get(cached)).status, 307);
  const prepared = await Promise.all([1, 2].map(async () => (await get(cached + '&warm=1')).json()));
  assert.ok(prepared.every((t) => t.prepared));
  const read = (range) => fetch(root + cached, { headers: { Range: range } });
  const first = await read('bytes=0-3');
  assert.equal(first.status, 206);
  assert.equal(await first.text(), 'RIFF');
  assert.equal((await read('bytes=-20')).headers.get('content-range'), 'bytes 384024-384043/384044');
  assert.equal((await read('bytes=384044-')).status, 416);
  assert.equal((await get(cached + '&dl=1')).status, 403);
  assert.equal((await (await get(cached)).arrayBuffer()).byteLength, 384044);
  console.log(
    'PASS cold redirect, concurrent warm, full cached WAV, seek and suffix ranges, album and permissions',
  );
  const released = await get(
    '/api/resolve?mode=recording&id=dz_3652303972&artist=The%20Neighbourhood&title=Hula%20Girl&duration=244',
  );
  assert.equal((await released.json()).youtubeCandidates[0], '4Jq0ChdhGk4');
  const prefix = '/api/stream/';
  const master = prefix + 'it_23?artist=Fixture&duration=217&title=Song';
  assert.equal((await get(master)).headers.get('location'), 'https://audio.example.org/a.mp3');
  assert.equal((await get(master + '&retry=1')).headers.get('location'), 'https://backup.example.org/a.mp3');
  assert.equal((await get(master + '&dl=1')).status, 403);
  console.log('PASS primary, backup, downloads blocked');
  const warm = await get(master + '&warm=1');
  assert.equal(warm.status, 200);
  assert.deepEqual(await warm.json(), { ok: true });
  const hidden = await get(prefix + 'dz_15?artist=Fixture&duration=240&title=Hidden&warm=1');
  assert.deepEqual(await hidden.json(), { ok: true, audioId: 'au_G123' });
  assert.equal((await get(prefix + 'dz_15?artist=Fixture&duration=240&title=Outage&warm=1')).status, 503);
  assert.equal(
    (await get(prefix + 'dz_1038552?artist=Alice+in+Chains&duration=256&title=Nutshell&warm=1')).status,
    404,
  );
  console.log('PASS warm results, title fallback, unrelated artist, failed check vs missing audio');
  const chosen = await get(prefix + 'dz_17?artist=Fixture&duration=240&title=Original');
  assert.equal(chosen.status, 307);
  assert.equal(chosen.headers.get('location'), 'https://api.audius.co/v1/tracks/A123/stream');
  for (const [id, status] of [
    ['au_A123', 307],
    ['au_A123?dl=1', 403],
    ['au_B123?dl=1', 307],
    ['au_C123', 404],
    ['au_D123', 404],
    ['it_1?artist=Fixture&duration=240&title=Other', 404],
    ['it_1?artist=Fixture&duration=30&title=Original', 400],
    ['dz_1?artist=Fixture&duration=210&title=Original', 404],
    ['it_1?artist=Fixture&duration=240&title=Original%20Live', 400],
  ])
    assert.equal((await get(prefix + id)).status, status, id);
  console.log(
    'PASS feed, public streams, download permission, gated media, previews, mismatched versions, missing recordings',
  );
} finally {
  app.kill();
}
