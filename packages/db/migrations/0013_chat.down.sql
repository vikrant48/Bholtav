-- Rolls back 0013_chat.sql. Dropping the partitioned messages table drops all of its partitions
-- (monthly ones created since by the maintenance job included); dropping conversations drops its
-- triggers.
DROP TABLE "messages";
DROP TABLE "conversations";
DROP FUNCTION conversations_check_seller();

-- PostgreSQL cannot remove a value from an enum: recreate media_purpose without 'chat_image'.
-- Refuse while chat photos exist (delete them, and their files, first): they cannot be kept.
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM media WHERE purpose::text = 'chat_image') THEN
		RAISE EXCEPTION 'cannot roll back 0013_chat: media rows with purpose chat_image exist'
			USING ERRCODE = 'object_in_use';
	END IF;
END
$$;
-- The CHECK constraints that compare purpose hold constants of the old type, which cannot be
-- compared with the new one: drop them first and re-create them unchanged afterwards (definitions
-- from 0005_media.sql and 0010_media_video_clips.sql).
ALTER TABLE "media" DROP CONSTRAINT "media_storage_key_check";
ALTER TABLE "media" DROP CONSTRAINT "media_ready_check";
ALTER TABLE "media" DROP CONSTRAINT "media_clip_check";
ALTER TYPE "public"."media_purpose" RENAME TO "media_purpose_0013_old";
CREATE TYPE "public"."media_purpose" AS ENUM('listing_photo', 'listing_video', 'avatar');
ALTER TABLE "media" ALTER COLUMN "purpose" TYPE "public"."media_purpose"
	USING "purpose"::text::"public"."media_purpose";
DROP TYPE "public"."media_purpose_0013_old";
ALTER TABLE "media" ADD CONSTRAINT "media_storage_key_check" CHECK (("media"."purpose" = 'listing_video') = ("media"."storage_key" IS NULL));
ALTER TABLE "media" ADD CONSTRAINT "media_ready_check" CHECK ("media"."status" <> 'ready' OR (CASE WHEN "media"."purpose" = 'listing_video'
        THEN "media"."mux_playback_id" IS NOT NULL AND "media"."duration_seconds" IS NOT NULL
        ELSE "media"."variants" IS NOT NULL AND "media"."width" > 0 AND "media"."height" > 0 END));
ALTER TABLE "media" ADD CONSTRAINT "media_clip_check" CHECK (("media"."clip_start_seconds" IS NULL) = ("media"."clip_end_seconds" IS NULL)
        AND ("media"."clip_start_seconds" IS NULL OR ("media"."purpose" = 'listing_video'
          AND "media"."clip_start_seconds" >= 0
          AND "media"."clip_end_seconds" - "media"."clip_start_seconds" BETWEEN 4.999 AND 10.001)));
