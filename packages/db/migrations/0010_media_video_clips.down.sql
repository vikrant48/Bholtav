-- Rolls back 0010_media_video_clips.sql (trimmed listing videos, Step 9).
ALTER TABLE "media" DROP CONSTRAINT "media_clip_asset_check";
ALTER TABLE "media" DROP CONSTRAINT "media_clip_check";
ALTER TABLE "media" DROP CONSTRAINT "media_mux_clip_asset_id_key";
ALTER TABLE "media" DROP COLUMN "mux_clip_asset_id";
ALTER TABLE "media" DROP COLUMN "clip_end_seconds";
ALTER TABLE "media" DROP COLUMN "clip_start_seconds";
