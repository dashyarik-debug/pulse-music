export type TrackSource = 'deezer' | 'itunes' | 'upload' | 'audius' | 'radio';

export type Track = {
  id: string; // prefixed: dz_..., it_..., up_..., au_..., rd_...
  title: string;
  artist: string;
  artistId?: string;
  album?: string;
  albumId?: string;
  artwork?: string;
  artworkLarge?: string;
  duration: number; // seconds (0 for live radio)
  genre?: string;
  mood?: string;
  playCount?: number;
  isrc?: string;
  explicit?: boolean;
  source?: TrackSource;
  /** True when direct full-length audio MP3/stream is guaranteed (uploads, free indie MP3, live radio, or linked direct MP3). */
  isFullAudio?: boolean;
  /** True for 24/7 live radio streams */
  isLive?: boolean;
  /** Resolved official YouTube video ID for full-length YT IFrame playback */
  youtubeId?: string;
  /** Ranked fallback full-length YouTube video IDs in case candidate #0 is embed-restricted */
  youtubeCandidates?: string[];
  /** null/undefined = studio master; otherwise "Live", "Акустика", "Ремикс" … */
  versionLabel?: string | null;
  /** Optional direct full-length audio URL linked to this track */
  directAudioUrl?: string;
  /** Official 30-second preview MP3 URL (Deezer / iTunes) — last-resort fallback when no full-length source exists. */
  previewUrl?: string;
  /** Raw upstream stream URL for radio stations */
  radioStreamUrl?: string;
};

export type ArtistSummary = {
  id: string; // e.g. dz_4505880
  name: string;
  picture?: string;
  pictureLarge?: string;
  fans?: number;
};

export type AlbumSummary = {
  id: string; // e.g. dz_62145332
  title: string;
  artist: string;
  artistId?: string;
  cover?: string;
  coverLarge?: string;
  releaseDate?: string;
  trackCount?: number;
};

export type ArtistDetail = {
  artist: ArtistSummary;
  topTracks: Track[];
  albums: AlbumSummary[];
};

export type AlbumDetail = {
  album: AlbumSummary;
  tracks: Track[];
};

export type DownloadMeta = {
  track: Track;
  size: number; // bytes
  savedAt: number;
};

export type GenreDef = {
  name: string;
  label: string;
  deezerId: number;
  audiusGenre?: string;
  gradient: string;
};
