// Run after npm run build. A local HTTP fixture stands in for Render.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
const count = new Map();
const fixture = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/health') return res.end('ok');
  if (req.headers.authorization !== 'Bearer test-only') {
    res.writeHead(401);
    return res.end();
  }
  const title = url.searchParams.get('title');
  const attempt = (count.get(title) || 0) + 1;
  count.set(title, attempt);
  if (title === 'missing' || (title === 'retry' && attempt === 1)) {
    res.writeHead(title === 'missing' ? 404 : 500);
    return res.end();
  }
  const headers = {
    'Content-Type': 'audio/mp4',
    'X-Duration': title === 'preview' ? 30 : 240,
    'Accept-Ranges': 'bytes',
  };
  if (req.headers.range === 'bytes=0-1') {
    res.writeHead(206, { ...headers, 'Content-Range': 'bytes 0-1/4', 'Content-Length': 2 });
    return res.end('AB');
  }
  res.writeHead(200, headers);
  res.end('ABCD');
});
fixture.listen(0, '127.0.0.1');
await once(fixture, 'listening');
const port = process.env.TEST_PORT || '3219';
const root = 'http://127.0.0.1:' + port;
const app = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', port, '-H', '127.0.0.1'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    DATABASE_URL: '',
    STREAM_API_TOKEN: 'test-only',
    STREAM_API_URL: 'http://127.0.0.1:' + fixture.address().port,
  },
});
try {
  for (let n = 0; n < 80; n++) {
    if (app.exitCode !== null) throw new Error('Next.js failed to start');
    const status = await fetch(root + '/api/keepalive').catch(() => null);
    if (status?.ok) {
      assert.equal((await status.json()).ready, true);
      break;
    }
    await delay(250);
  }
  const request = (title, headers = {}) =>
    fetch(root + '/api/stream/dz_17?artist=Fixture&duration=240&title=' + title, { headers });
  const valid = await request('retry');
  assert.equal(await valid.text(), 'ABCD');
  assert.equal(count.get('retry'), 2);
  assert.equal((await request('missing')).status, 404);
  assert.equal(count.get('missing'), 2);
  assert.equal((await request('preview')).status, 502);
  const probe = await request('range', { Range: 'bytes=0-1' });
  assert.equal(probe.status, 206);
  assert.equal(probe.headers.get('content-range'), 'bytes 0-1/4');
  assert.equal(await probe.text(), 'AB');
  assert.equal((await (await request('warm&warm=1')).json()).ok, true);
  console.log('PASS health, 500 retry, bounded 404, preview rejection, byte range, warm');
} finally {
  app.kill();
  fixture.closeAllConnections();
  fixture.close();
}
