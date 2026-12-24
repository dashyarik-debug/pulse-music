const realFetch = globalThis.fetch;
const base = {
  title: 'Original',
  duration: 240,
  user: { name: 'Fixture' },
  is_available: true,
  is_streamable: true,
  is_stream_gated: false,
  access: { stream: true, download: true },
};
const tracks = [
  { ...base, id: 'A123' },
  { ...base, id: 'B123', title: 'Second', is_downloadable: true, is_download_gated: false },
  { ...base, id: 'C123', is_stream_gated: true },
  { ...base, id: 'D123', duration: 30 },
  { ...base, id: 'E123', title: 'Original (live)' },
];
globalThis.fetch = (input, init) => {
  const url = new URL(input.url || input);
  if (url.host === 'audio.example.org' && url.pathname === '/test.wav') {
    const bytes = Buffer.alloc(8000 * 48 + 44, 128);
    bytes.write('RIFF');
    bytes.writeUInt32LE(bytes.length - 8, 4);
    bytes.write('WAVEfmt ', 8);
    bytes.writeUInt32LE(16, 16);
    bytes.writeUInt16LE(1, 20);
    bytes.writeUInt16LE(1, 22);
    bytes.writeUInt32LE(8000, 24);
    bytes.writeUInt32LE(8000, 28);
    bytes.writeUInt16LE(1, 32);
    bytes.writeUInt16LE(8, 34);
    bytes.write('data', 36);
    bytes.writeUInt32LE(bytes.length - 44, 40);
    return Promise.resolve(
      new Response(bytes, {
        headers: { 'Content-Type': 'audio/wav', 'Content-Length': String(bytes.length) },
      }),
    );
  }
  if (url.host === 'api.audius.co') {
    const q = url.searchParams.get('query');
    if (q?.includes('Outage')) return Promise.resolve(new Response(null, { status: 503 }));
    if (q === 'Fixture Hidden') return Promise.resolve(Response.json({ data: [] }));
    if (q === 'Hidden')
      return Promise.resolve(
        Response.json({
          data: [
            { ...base, id: 'F123', title: 'Hidden', user: { name: 'Different Artist' } },
            { ...base, id: 'G123', title: 'Hidden' },
          ],
        }),
      );
    const name = url.pathname.split('/').pop();
    return Promise.resolve(
      Response.json({
        data: ['search', 'trending'].includes(name) ? tracks : tracks.find((x) => x.id === name),
      }),
    );
  }
  if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') return realFetch(input, init);
  throw new Error('Unexpected request in test');
};
