// Used by Next.js, the player and the Render worker. Keep this module dependency free.
const alternate =
  /\b(?:covers?|tribute|karaoke|bootleg|mashup|remix(?:ed)?|rmx|rework|slowed|reverb(?:ed)?|sp(?:ed|eed)[ -]?up|nightcore|radio[ -]?(?:edit|version|mix)|club mix|extended (?:mix|edit)|edit|acoustic|stripped|unplugged|concert|instrumental|demo|alternate take|teaser|preview|snippet|sample|shorts?|8d|16d|live (?:at|from|in|on|session|version|performance|concert|show|\d{4})|performed by|made famous by|in the style of)\b|(?:^|[-–—([|:]\s*|\s)live(?:$|[)\] |\-–—,:])|кавер|караоке|трибьют|ремикс|концерт|лайв|вживую|акустич|минусовк|замедлен|ускоренн|отрывок|превью/iu;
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
        ''
      )
      .replace(/\s*[-–—]\s*\d{0,4}\s*remaster(?:ed)?\b.*$/i, '')
      .trim() || title
  );
}
export type Song = { artist: string; title: string; duration: number };
export function studioScore(song: Song, title: string, channel: string, seconds: number) {
  if (!fitsDuration(seconds, song.duration) || isAlternate(title, channel, song.title, song.artist)) return -1;
  const artist = canonical(song.artist.split(/\s+(?:feat\.?|ft\.?)\s+/i)[0]);
  const owner = canonical(channel.replace(/\s*(?:-\s*topic|vevo|official(?: channel)?)$/i, ''));
  const primary = canonical(song.artist.split(/, | & | x /i)[0]);
  if (!artist || (owner !== artist && owner !== primary)) return -1;
  const key = canonical(stripEditionSuffix(song.title));
  const candidate = canonical(
    stripEditionSuffix(
      title.replace(
        /\s*[(\[]?(?:official\s+)?(?:audio|lyrics?|lyric video|music video|video|официальное аудио)[)\]]?\s*$/i,
        ''
      )
    )
  );
  if (!key || (candidate !== key && candidate !== artist + key && candidate !== primary + key)) return -1;
  const topic = /-\s*topic$/i.test(channel);
  return (
    (topic ? 120 : /official audio/i.test(title) ? 100 : 75) -
    (song.duration ? Math.abs(seconds - song.duration) : 0)
  );
}
