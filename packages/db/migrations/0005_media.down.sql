-- Rolls back 0005_media.sql.
ALTER TABLE "profiles" DROP COLUMN "avatar_media_id";
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_avatar_key_check" CHECK (char_length("profiles"."avatar_key") BETWEEN 1 AND 512);
DROP TABLE "listing_media";
DROP TABLE "webhook_events";
DROP TABLE "media";
DROP TYPE "media_status";
DROP TYPE "media_purpose";
