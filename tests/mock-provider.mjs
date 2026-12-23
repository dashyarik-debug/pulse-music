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
  if (url.host === 'api.audius.co') {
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
