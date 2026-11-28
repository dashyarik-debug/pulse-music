/**
 * Detects whether a resolved recording is the studio master or an alternate
 * rendition (live / acoustic / remix …) so the UI can label it honestly.
 */

export type VersionKind =
  | 'studio'
  | 'live'
  | 'acoustic'
  | 'remix'
  | 'sped'
  | 'slowed'
  | 'instrumental'
  | 'cover'
  | 'demo'
  | 'radio';

const RULES: Array<{ kind: VersionKind; label: string; re: RegExp }> = [
  { kind: 'cover', label: 'Кавер', re: /\b(cover|кавер|перепев\w*|tribute|трибьют)\b/i },
  {
    kind: 'live',
    label: 'Live',
    re: /[\(\[]\s*live\b|[-–—]\s*live\b|\blive\s+(?:at|in|from|on|version|performance|session|show|concert)\b|\b(?:концерт\w*|вживую|лайв)\b|\bunplugged\b/i,
  },
  { kind: 'acoustic', label: 'Акустика', re: /\b(acoustic|акустик\w*|stripped|piano\s+version)\b/i },
  { kind: 'remix', label: 'Ремикс', re: /\b(remix|ремикс|rework|flip|bootleg|mashup|мэшап|club\s+mix|dance\s+version)\b/i },
  { kind: 'sped', label: 'Ускорено', re: /\b(sped\s*up|speed\s*up|nightcore)\b/i },
  { kind: 'slowed', label: 'Замедлено', re: /\b(slowed|reverb|8d|16d)\b/i },
  { kind: 'instrumental', label: 'Инструментал', re: /\b(instrumental|минусовка|karaoke|караоке|acapella)\b/i },
  { kind: 'demo', label: 'Демо', re: /\b(demo|rough\s+mix|alternate\s+(?:take|version)|re-?record\w*|перезапис\w*)\b/i },
  { kind: 'radio', label: 'Radio edit', re: /\bradio\s+edit\b/i },
];

/** Remaster / reissue markers are still the studio master — never treat them as alternates. */
const STUDIO_SAFE =
  /\b(remaster\w*|ремастер\w*|reissue|anniversary|deluxe|bonus|explicit|clean|mono|stereo|\d{4}\s*mix)\b/i;

export type VersionInfo = { kind: VersionKind; label: string | null };

export function detectVersion(...parts: Array<string | null | undefined>): VersionInfo {
  const hay = parts.filter(Boolean).join(' ');
  if (!hay) return { kind: 'studio', label: null };

  for (const rule of RULES) {
    if (rule.re.test(hay)) return { kind: rule.kind, label: rule.label };
  }
  return { kind: 'studio', label: null };
}

/** True when the user explicitly asked for an alternate version in the track title itself. */
export function requestedAlternate(title?: string | null, artist?: string | null): boolean {
  return detectVersion(title, artist).kind !== 'studio';
}

export { STUDIO_SAFE };
