import type { Track } from './types';
import { canonical, fitsDuration, isAlternate, stripEditionSuffix } from './studio';

// Public YouTube release identifiers, never media links. Open only in a visible player.
// The original release or the named remaster is preferred over compilations.
const entries: Record<string, Record<string, string[]>> = {
  'The Neighbourhood': {
    'Hula Girl': ['4Jq0ChdhGk4', 't5XiKlRIxVQ'],
    OMG: ['_LcKRDJFS9U', 'MymuBmKpOPE'],
    Lovebomb: ['A1b-PBA0wTg', 'yInCkHinoP8'],
    Private: ['tWj0K7OaXTg', 'HWzqO-1nTbw'],
    'Lil Ol Me': ['ZSndQswsyYk', 'rIVKotkbpiI'],
    Planet: ['lSTpS_20GAk', 'hgPxMIMFef4'],
    'Holy Ghost': ['LRacyJUqKsM', '6AAfG-2whaQ'],
    Rabbit: ['pZpSBDTclLY', 'ARLrqXKXmtg'],
    Tides: ['84hwErGY0aw'],
    'Daisy Chain': ['4U9zKV38hfA'],
    Zombie: ['JpUzynzrJnw'],
    'Mama Drama': ['v7hQqlhcVOo'],
    Crushed: ['Z3kf8A_Xjzk'],
    Mute: ['14A6D0esVEI', 'nWKyIImIcDU'],
    'Stupid Boy': ['4L89B9buh6w', '7g-gUIWodao'],
    Start: ['EV05dqkLE50'],
    Bed: ['8_E3D8rpd3w'],
    'Red Flag': ['bc8fZA9SDEg'],
    Lulu: ['K65voUUlnDE'],
    'Good Grief': ['wE7TTDCDImE'],
    'Sweater Weather': ['cULQhvuq1Zc'],
    'Daddy Issues': ['lqSgsq4Bn2c', 'wZhPUQJXORg'],
    Softcore: ['NIma5XOxBq0', 'pKROhL1kvFM'],
    'The Beach': ['bShFqyt6Ad8', '7Rec788BVJo'],
    'You Get Me So High': ['hHSm49uE9Qg'],
    Reflections: ['nhys3nF4ZDU', 't7p0_W-dTf4'],
    'Cry Baby': ['r4LGe12tNR8', 'W3xX-ASKDAE'],
    Afraid: ['6o9Cy7Zv7aY', 'x90TjWNpyBw'],
    'A Little Death': ['CDtjEV9RXIU', '474DkoBg4q8'],
    Stargazing: ['NhO5-OUecvY'],
    Nervous: ['b6o9cAzEFb0'],
    Blue: ['U424o7kbehg'],
    Sadderdaze: ['tWxXYiQwXqU'],
    Paradise: ['2ybATmDkg90'],
    Prey: ['2IE3T9mcqyM', '_Ydz6t8tg-w'],
    Wires: ['fRoWZPn2EEc', 'w-0XOTVFs2k'],
    Flawless: ['hsA0ju6OSig', 'saLOBJpm_MM'],
    'Fallen Star': ['54kTO17-j_0', 'hpqpUs70t8g'],
  },
  'Alice In Chains': {
    'Would?': ['1cV7Og5wsdI'],
    Nutshell: ['G23iLGhh9lo', 'z2RLXw7AOI8'],
    'Man in the Box': ['H1i5HaQV9ck', '97ScjPlULh4'],
    'Down in a Hole': ['gWUZHVT-qQY'],
    Rooster: ['US13AiH7wEs'],
    'Them Bones': ['MNMqyrhPrXY', 'jQRtyMJJCPs'],
    'Angry Chair': ['TsPQk1N5ZkQ'],
    'Rain When I Die': ['v8uJoLJJP70', 'kHB6dpMfAbU'],
    'Dam That River': ['UVFd4tpphvE', 'ZpoKlbRW_8Q'],
    Sickman: ['XTwi4GsfcHw', 'C-bsqsgDAnE'],
    Junkhead: ['bjOG0meK-vk'],
    Dirt: ['kfmatjm2NdU', 'p_gerZ5UeXs'],
    'Hate to Feel': ['OMXwCR0-eyw', 'NF1X6O68J2s'],
    'We Die Young': ['3EcqOR5gt_M', 'mZelGvfuiGc'],
    'Bleed the Freak': ['JCZPWTfw5OI'],
    'Sea of Sorrow': ['Bbs-G3FgRZI', 'nBlqmw9dtHg'],
    Sunshine: ['2maHkdezdEc'],
    'Love, Hate, Love': ['0ztdtvXmrFc'],
    'I Stay Away': ['qCeGRQtA0PU', 's7x8ckU6S2Q'],
    'No Excuses': ['LndCI6aHwC8', 'sXgLO1NgC_4'],
    'Rotten Apple': ['poo2xaEhrHE'],
    'Swing on This': ['Uj3R2ASEMDE'],
    'Whale & Wasp': ['1VvvPGXQ1RM'],
    'Heaven Beside You': ['dIE-6w72bDo'],
    Again: ['KGoPC3QpBTQ', 't7bQ_UQWpt4'],
    Grind: ['o6xtQGGz5ss', 'q9deNoEW4KI'],
    'Sludge Factory': ['70_szWBOaic'],
    'Over Now': ['Id3h3eRiuOs'],
    'Got Me Wrong': ['IDFSAvTwnb0'],
    Brother: ['nH8BgfluCJA'],
    'Check My Brain': ['YKcqKmoCeXg', 'rvo8__-6eTg'],
    'Your Decision': ['p7jFI4fLp98'],
    'Black Gives Way to Blue': ['QEdRGw_M80E'],
    "Don't Follow": ['CqO4vBSLHMw'],
    Confusion: ['MljsevVmA8g', 'ipKGqw9k_B0'],
    'I Know Somethin (Bout You)': ['ucp1yNPDu-Y', 'N5_lDkHOEMw'],
    "I Can't Remember": ['_2Wi0m5qPMc', '74Vzhss76kM'],
    'Real Thing': ['mHCcU_ajsYo', 'iy_oKAOMveU'],
    "It Ain't Like That": ['iTOZ4snT7Sg', 'lSGnQ5TP8kM'],
    'Put You Down': ['XDVWRMHLisg'],
    Untitled: ['wfCCgfRrT_c'],
    'God Smack': ['ugT4QtlqWNs'],
    'Would? (2022 Remaster)': ['4L56DPmFl8w'],
  },
};
const index = new Map<string, string[]>();
for (const [artist, titles] of Object.entries(entries)) {
  for (const [name, ids] of Object.entries(titles)) index.set(canonical(artist) + '/' + canonical(name), ids);
}
export function releaseIds(track: Track) {
  if (
    !/^(it|dz)_\d+$/.test(track.id) ||
    !fitsDuration(track.duration, 0) ||
    isAlternate(track.title, track.artist, track.album)
  )
    return [];
  const prefix = canonical(track.artist) + '/';
  return (
    index.get(prefix + canonical(track.title)) ??
    index.get(prefix + canonical(stripEditionSuffix(track.title))) ??
    []
  );
}
export function releaseQueue(tracks: Track[]) {
  return tracks.flatMap((t) => {
    const ids = releaseIds(t);
    return ids.length ? [{ ...t, youtubeId: ids[0], youtubeCandidates: ids }] : [];
  });
}
