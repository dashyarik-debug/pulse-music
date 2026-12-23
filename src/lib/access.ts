/** Public playback and the right to save a copy are different permissions. */
export type Permissions = {
  is_streamable?: boolean;
  is_stream_gated?: boolean;
  is_downloadable?: boolean;
  is_download_gated?: boolean;
  is_available?: boolean;
  is_unlisted?: boolean;
  is_delete?: boolean;
  is_scheduled_release?: boolean;
  stream_conditions?: unknown;
  download_conditions?: unknown;
  cover_original_song_title?: string;
  cover_original_artist?: string;
  access?: { stream?: boolean; download?: boolean };
  remix_of?: { tracks?: unknown[] };
};
export function openStream(t: Permissions) {
  return (
    t.is_streamable === true &&
    t.is_stream_gated === false &&
    !t.stream_conditions &&
    t.access?.stream === true &&
    t.is_available === true &&
    !t.is_unlisted &&
    !t.is_delete &&
    !t.is_scheduled_release &&
    !t.remix_of?.tracks?.length &&
    !t.cover_original_song_title &&
    !t.cover_original_artist
  );
}
export function canDownload(t: Permissions) {
  return (
    openStream(t) &&
    t.is_downloadable === true &&
    t.is_download_gated === false &&
    t.access?.download === true &&
    !t.download_conditions
  );
}
