// Used by Next.js, the player and the Render worker. Keep this module dependency free.
const alternate =
  /\b(?:covers?|lullaby (?:version|rendition|cover)s?|(?:8|16)[ -]?bit(?: arcade| emulation| version)?|chiptune|soundalike|piano (?:rendition|version)|orchestral version|backing track|re-recorded|tribute|karaoke|bootleg|mashup|remix(?:ed)?|rmx|rework|slowed|reverb(?:ed)?|sp(?:ed|eed)[ -]?up|nightcore|radio[ -]?(?:edit|version|mix)|club mix|extended (?:mix|edit)|edit|acoustic|stripped|unplugged|concert|instrumental|demo|alternate take|teaser|preview|snippet|sample|shorts?|8d|16d|live (?:at|from|in|on|session|version|performance|concert|show|\d{4})|performed by|made famous by|in the style of)\b|(?:^|[-–—([|:]\s*|\s)live(?:$|[)\] |\-–—,:])|кавер|караоке|трибьют|ремикс|концерт|лайв|вживую|акустич|минусовк|замедлен|ускоренн|отрывок|превью/iu;
export function isAlternate(...fields: (string | undefined | null)[]) {
  return fields.some((field) => field && alternate.test(field.normalize('NFKC').trim()));
}
export function fitsDuration(actual: number, expected: number) {
  return (
    Number.isFinite(actual) &&
    actual > 35 &&
    Number.isFinite(expected) &&
    (expected === 0 ||
      (expected > 35 && Math.abs(actual - expected) <= Math.min(7, Math.max(3, expected * 0.025))))
  );
}
export function canonical(text: string) {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}]/gu, '');
}
export function stripEditionSuffix(title: string) {
  return (
    title
      .replace(
        /\s*[(\[][^)\]]*\b(?:feat|ft|with|remaster(?:ed)?|explicit|album version|deluxe|edition)\b[^)\]]*[)\]]/gi,
        '',
      )
      .replace(/\s*[-–—]\s*\d{0,4}\s*remaster(?:ed)?\b.*$/i, '')
      .trim() || title
  );
}
export type Song = { artist: string; title: string; duration: number };
export function studioScore(song: Song, title: string, channel: string, seconds: number) {
  if (!fitsDuration(seconds, song.duration) || isAlternate(title, channel, song.title, song.artist))
    return -1;
  const artist = canonical(song.artist.split(/\s+(?:feat\.?|ft\.?)\s+/i)[0]);
  const owner = canonical(channel.replace(/\s*(?:-\s*topic|vevo|official(?: channel)?)$/i, ''));
  const primary = canonical(song.artist.split(/, | & | x /i)[0]);
  if (!artist || (owner !== artist && owner !== primary)) return -1;
  const key = canonical(stripEditionSuffix(song.title));
  const candidate = canonical(
    stripEditionSuffix(
      title.replace(
        /\s*[(\[]?(?:official\s+)?(?:audio|lyrics?|lyric video|music video|video|официальное аудио)[)\]]?\s*$/i,
        '',
      ),
    ),
  );
  if (!key || (candidate !== key && candidate !== artist + key && candidate !== primary + key)) return -1;
  const topic = /-\s*topic$/i.test(channel);
  return (
    (topic ? 120 : /official audio/i.test(title) ? 100 : 75) -
    (song.duration ? Math.abs(seconds - song.duration) : 0)
  );
}

export function exactAlbumQuery(query: string, album: { artist: string; title: string }) {
  const name = canonical(query);
  if (!name || query.trim().endsWith('+') !== album.title.trim().endsWith('+')) return false;
  const title = stripEditionSuffix(album.title);
  return [album.artist + ' ' + title, title + ' ' + album.artist].some((t) => canonical(t) === name);
}

type Recording = Song & { isrc?: string; album?: string };
export function sameRecording(song: Recording, candidate: Recording) {
  if (
    !fitsDuration(candidate.duration, song.duration) ||
    isAlternate(song.title, song.album, song.artist, candidate.title, candidate.album, candidate.artist)
  )
    return false;
  if (song.isrc && candidate.isrc) return song.isrc.toUpperCase() === candidate.isrc.toUpperCase();
  return studioScore(song, candidate.title, candidate.artist, candidate.duration) >= 0;
}

// A filename alone is insufficient. Album imports must agree on title and measured length.
export function matchAlbumFile<T extends Recording>(name: string, seconds: number, tracks: T[]) {
  const base = name
    .replace(/\.[^.]+$/, '')
    .replace(/_/g, ' ')
    .normalize('NFKC')
    .trim();
  if (!base || isAlternate(base) || !fitsDuration(seconds, 0)) return null;
  const title = base.replace(/^(?:cd\s*\d+[ ._-]+)?(?:\d{1,2}-)?\d{1,3}(?:[.)\s_-]+|\s*[-–—]\s*)/i, '');
  const hits = tracks.filter((t) => {
    if (!fitsDuration(seconds, t.duration) || isAlternate(t.title, t.album, t.artist)) return false;
    const key = canonical(stripEditionSuffix(t.title));
    return (
      !!key &&
      [title, base].some((v) => {
        const text = canonical(stripEditionSuffix(v));
        return text === key || text === canonical(t.artist) + key || text === key + canonical(t.artist);
      })
    );
  });
  return hits.length === 1 ? hits[0] : null;
}

export function exactSongQuery(q: string, t: Song) {
  const query = canonical(q);
  const artist = canonical(t.artist);
  const title = canonical(stripEditionSuffix(t.title));
  return !!artist && !!title && (query === artist + title || query === title + artist);
}

// A music video can have the same duration as a song. Only accept label audio
// uploads or artist Topic recordings for the separate embedded release button.
export function studioPublication(title: string, channel: string) {
  return (
    !/\b(?:video|lyric[s]?|visuali[sz]er|performance|concert|shorts?)\b|клип/iu.test(title) &&
    !isAlternate(title, channel) &&
    (/-\s*topic$/i.test(channel) || /official audio|официальное аудио/iu.test(title))
  );
}
