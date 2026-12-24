import type { Track } from './types';
const links = new Map<string, { url: string; until: number }>();
export function rememberStreams(entries: Record<string, string>) {
  for (const [id, url] of Object.entries(entries)) {
    if (!/^au_[a-z0-9]+$/i.test(id) || !/^https:\/\/[a-z\d.-]+\/tracks\/cidstream\//i.test(url)) continue;
    if (links.size >= 32) links.delete(links.keys().next().value!);
    links.set(id, { url, until: Date.now() + 90000 });
  }
}
export function hasFreshStream(id: string) {
  return (links.get(id)?.until ?? 0) > Date.now() + 15000;
}
export function playableId(t: Track) {
  return t.source === 'audius' ? t.id : t.audioId;
}
export function audioSource(t: Track, refresh = false) {
  if (refresh && playableId(t)) links.delete(playableId(t)!);
  if (refresh && (t.licensed || (t.directAudioUrl && /^(it|dz)_/.test(t.id)))) return null;
  if (t.directAudioUrl && /^(https:\/\/|\/api\/stream\/up_\d+$)/i.test(t.directAudioUrl))
    return t.directAudioUrl;
  const id = playableId(t);
  if (id && /^au_[a-z0-9]+$/i.test(id)) {
    const cached = links.get(id);
    if (!refresh && cached && cached.until > Date.now()) return cached.url;
    return 'https://api.audius.co/v1/tracks/' + id.slice(3) + '/stream';
  }
  return null;
}

export function query(track: Track) {
  const params = new URLSearchParams({
    id: track.id,
    artist: track.artist,
    title: track.title,
    duration: String(track.duration || 0),
  });
  if (track.isrc) params.set('isrc', track.isrc);
  return params;
}
