/**
 * Region detection + "restricted network" logic.
 *
 * Countries where YouTube / Google CDN is blocked, throttled or unreliable,
 * so the app must route 100% of media through our own server tunnel.
 */
export const RESTRICTED_COUNTRIES = new Set(['RU', 'BY', 'CN', 'IR', 'KP', 'TM', 'SY']);

/** Timezones that reliably indicate a restricted region. */
const RESTRICTED_TIMEZONES = [
  'Europe/Moscow',
  'Europe/Kaliningrad',
  'Europe/Samara',
  'Europe/Volgograd',
  'Europe/Saratov',
  'Europe/Astrakhan',
  'Europe/Ulyanovsk',
  'Europe/Kirov',
  'Europe/Simferopol',
  'Europe/Minsk',
  'Asia/Yekaterinburg',
  'Asia/Omsk',
  'Asia/Novosibirsk',
  'Asia/Novokuznetsk',
  'Asia/Barnaul',
  'Asia/Tomsk',
  'Asia/Krasnoyarsk',
  'Asia/Irkutsk',
  'Asia/Chita',
  'Asia/Yakutsk',
  'Asia/Khandyga',
  'Asia/Vladivostok',
  'Asia/Ust-Nera',
  'Asia/Magadan',
  'Asia/Sakhalin',
  'Asia/Srednekolymsk',
  'Asia/Kamchatka',
  'Asia/Anadyr',
  'Asia/Shanghai',
  'Asia/Urumqi',
  'Asia/Tehran',
  'Asia/Pyongyang',
  'Asia/Ashgabat',
  'Asia/Damascus',
];

const TZ_TO_COUNTRY: Record<string, string> = {
  'Europe/Minsk': 'BY',
  'Asia/Shanghai': 'CN',
  'Asia/Urumqi': 'CN',
  'Asia/Tehran': 'IR',
  'Asia/Pyongyang': 'KP',
  'Asia/Ashgabat': 'TM',
  'Asia/Damascus': 'SY',
};

/** Email domains that strongly indicate the user is located in a restricted region. */
const RESTRICTED_EMAIL_DOMAINS: Record<string, string> = {
  'mail.ru': 'RU',
  'bk.ru': 'RU',
  'inbox.ru': 'RU',
  'list.ru': 'RU',
  'internet.ru': 'RU',
  'yandex.ru': 'RU',
  'ya.ru': 'RU',
  'yandex.com': 'RU',
  'rambler.ru': 'RU',
  'lenta.ru': 'RU',
  'autorambler.ru': 'RU',
  'vk.com': 'RU',
  'sberbank.ru': 'RU',
  'tutanota.ru': 'RU',
  'tut.by': 'BY',
  'mail.by': 'BY',
  'qq.com': 'CN',
  '163.com': 'CN',
  '126.com': 'CN',
  'sina.com': 'CN',
};

export type RegionVerdict = {
  country: string | null;
  restricted: boolean;
  /** Which signal produced the verdict */
  source: 'ip' | 'email' | 'timezone' | 'locale' | 'manual' | 'unknown';
  label: string;
};

export function countryLabel(code: string | null): string {
  switch (code) {
    case 'RU':
      return 'Россия';
    case 'BY':
      return 'Беларусь';
    case 'CN':
      return 'Китай';
    case 'IR':
      return 'Иран';
    case 'KP':
      return 'КНДР';
    case 'TM':
      return 'Туркменистан';
    case 'SY':
      return 'Сирия';
    default:
      return code ?? 'Не определено';
  }
}

/** Detects restricted region from an email address (domain + common RU/BY/CN providers). */
export function regionFromEmail(email?: string | null): RegionVerdict | null {
  if (!email) return null;
  const at = email.lastIndexOf('@');
  if (at < 0) return null;
  const domain = email.slice(at + 1).trim().toLowerCase();
  if (!domain) return null;

  const direct = RESTRICTED_EMAIL_DOMAINS[domain];
  if (direct) {
    return {
      country: direct,
      restricted: RESTRICTED_COUNTRIES.has(direct),
      source: 'email',
      label: countryLabel(direct),
    };
  }

  // Country-code TLD fallback: *.ru, *.by, *.cn, *.ir ...
  const tld = domain.split('.').pop() ?? '';
  const tldMap: Record<string, string> = { ru: 'RU', su: 'RU', by: 'BY', cn: 'CN', ir: 'IR', tm: 'TM', sy: 'SY' };
  const byTld = tldMap[tld];
  if (byTld) {
    return {
      country: byTld,
      restricted: RESTRICTED_COUNTRIES.has(byTld),
      source: 'email',
      label: countryLabel(byTld),
    };
  }

  return null;
}

/** Client-side detection using the device timezone and browser locale. */
export function regionFromDevice(): RegionVerdict {
  if (typeof Intl === 'undefined') {
    return { country: null, restricted: false, source: 'unknown', label: 'Не определено' };
  }

  let tz = '';
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    tz = '';
  }

  if (tz && RESTRICTED_TIMEZONES.includes(tz)) {
    const country = TZ_TO_COUNTRY[tz] ?? 'RU';
    return { country, restricted: true, source: 'timezone', label: countryLabel(country) };
  }

  if (typeof navigator !== 'undefined') {
    const langs = [navigator.language, ...(navigator.languages ?? [])].filter(Boolean).map((l) => l.toLowerCase());
    const localeMap: Array<[string, string]> = [
      ['ru-ru', 'RU'],
      ['ru-by', 'BY'],
      ['be-by', 'BY'],
      ['zh-cn', 'CN'],
      ['fa-ir', 'IR'],
    ];
    for (const [needle, code] of localeMap) {
      if (langs.includes(needle)) {
        return { country: code, restricted: RESTRICTED_COUNTRIES.has(code), source: 'locale', label: countryLabel(code) };
      }
    }
  }

  return { country: null, restricted: false, source: 'unknown', label: 'Не определено' };
}

/** Rewrites any external media URL through our same-origin image tunnel. */
export function tunnelImageUrl(url?: string | null): string | undefined {
  if (!url) return undefined;
  if (url.startsWith('/') || url.startsWith('data:') || url.startsWith('blob:')) return url;
  return `/api/img?u=${encodeURIComponent(url)}`;
}
