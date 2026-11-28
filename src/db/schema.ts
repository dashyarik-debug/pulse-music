import { integer, jsonb, pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core';

/**
 * User-uploaded full-length audio tracks stored on the server & playable/downloadable anywhere.
 */
export const uploadedTracks = pgTable('uploaded_tracks', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  artist: text('artist').notNull(),
  album: text('album'),
  duration: integer('duration').notNull().default(0),
  mimeType: text('mime_type').notNull().default('audio/mpeg'),
  fileSize: integer('file_size').notNull().default(0),
  fileName: text('file_name').notNull(),
  artworkUrl: text('artwork_url'),
  deviceId: text('device_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

/**
 * Cached / user-linked FULL-TRACK playback resolutions for official catalog tracks.
 * Maps a catalog track ID (e.g. dz_908604612) to ranked official full-length YouTube video IDs
 * and/or a verified full-length direct audio URL (never a 30s preview).
 */
export const trackResolutions = pgTable('track_resolutions', {
  trackId: text('track_id').primaryKey(),
  youtubeId: text('youtube_id'),
  youtubeCandidates: jsonb('youtube_candidates').$type<string[]>(),
  directAudioUrl: text('direct_audio_url'),
  source: text('source').notNull().default('auto'),
  /** null = studio master; otherwise "Live", "Акустика", "Ремикс" … */
  versionLabel: text('version_label'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

/**
 * Cloud-persisted liked tracks keyed by anonymous deviceId.
 */
export const deviceLikes = pgTable('device_likes', {
  id: serial('id').primaryKey(),
  deviceId: text('device_id').notNull(),
  trackId: text('track_id').notNull(),
  trackJson: jsonb('track_json').notNull(),
  likedAt: timestamp('liked_at').defaultNow().notNull(),
});
