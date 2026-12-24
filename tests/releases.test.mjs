import test from 'node:test';
import assert from 'node:assert/strict';
import { usePlayer } from '../src/store/app.ts';
import {
  exactAlbumQuery,
  exactSongQuery,
  isAlternate,
  matchAlbumFile,
  sameRecording,
} from '../src/lib/studio.ts';

const tracks = [
  {
    id: 'dz_1',
    artist: 'The Neighbourhood',
    title: 'Hula Girl',
    duration: 245,
    youtubeId: '4Jq0ChdhGk4',
    youtubeCandidates: ['4Jq0ChdhGk4'],
  },
  {
    id: 'dz_2',
    artist: 'The Neighbourhood',
    title: 'OMG',
    duration: 183,
    youtubeId: '_LcKRDJFS9U',
    youtubeCandidates: ['_LcKRDJFS9U'],
  },
];
test('album variants and complete title queries', () => {
  const album = { title: '(((((ultraSOUND)))))', artist: tracks[0].artist };
  assert.ok(exactAlbumQuery('The Neighbourhood Ultrasound', album));
  assert.ok(!exactAlbumQuery('The Neighbourhood Ultrasound+', album));
  assert.ok(exactAlbumQuery('The Neighbourhood Ultrasound+', { ...album, title: album.title + '+' }));
  assert.ok(
    exactSongQuery('Alice in Chains Would', {
      artist: 'Alice in Chains',
      title: 'Would? (2022 Remaster)',
      duration: 208,
    }),
  );
});
test('reject imitations and conflicting identifiers', () => {
  for (const t of [
    'Would? (8-Bit Alice In Chains Emulation)',
    'Would? (Lullaby Version of Alice in Chains)',
    'Would? (Piano version)',
  ])
    assert.ok(isAlternate(t));
  assert.equal(
    sameRecording({ ...tracks[0], isrc: 'USABC2300001' }, { ...tracks[0], isrc: 'USABC2300002' }),
    false,
  );
  assert.equal(sameRecording(tracks[0], { ...tracks[0], artist: 'Other' }), false);
});
test('numbered files require a unique title and matching duration', () => {
  assert.equal(matchAlbumFile('01. Hula Girl.mp3', 244, tracks), tracks[0]);
  assert.equal(matchAlbumFile('The Neighbourhood - OMG.flac', 182, tracks), tracks[1]);
  for (const [name, time] of [
    ['03. Hula Girl.mp3', 30],
    ['01. Other.mp3', 245],
    ['OMG.mp3', 245],
    ['Hula Girl (live).mp3', 245],
  ])
    assert.equal(matchAlbumFile(name, time, tracks), null);
  assert.equal(matchAlbumFile('Hula Girl.mp3', 245, [...tracks, tracks[0]]), null);
});
test('official YouTube queue is explicit, advances and stops when closed', () => {
  const get = usePlayer.getState;
  get().playTracks(tracks, 0);
  assert.equal(get().videoViewMode, 'cover');
  assert.equal(get().activeYoutubeId, null);
  get().playTracks(tracks, 0, { official: true });
  assert.equal(get().expanded, true);
  assert.equal(get().activeYoutubeId, tracks[0].youtubeId);
  get().next({ auto: true });
  assert.equal(get().activeYoutubeId, tracks[1].youtubeId);
  get().setExpanded(false);
  assert.equal(get().playing, false);
  assert.equal(get().officialMode, false);
  get().playTracks(tracks, 1);
  assert.equal(get().videoViewMode, 'cover');
  get().stop();
});

import { studioPublication } from '../src/lib/studio.ts';
test('release lookup is stricter than clip lookup', () => {
  assert.ok(studioPublication('Would?', 'Alice In Chains - Topic'));
  assert.ok(studioPublication('Alice In Chains - Nutshell (Official Audio)', 'AliceInChainsVEVO'));
  assert.ok(!studioPublication('Nutshell (Official Video)', 'AliceInChainsVEVO'));
  assert.ok(!studioPublication('Nutshell (Unplugged)', 'Alice In Chains - Topic'));
  assert.ok(!studioPublication('Nutshell', 'Other user'));
});
