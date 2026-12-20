ALTER TABLE "media" ADD COLUMN "clip_start_seconds" double precision;--> statement-breakpoint
ALTER TABLE "media" ADD COLUMN "clip_end_seconds" double precision;--> statement-breakpoint
ALTER TABLE "media" ADD COLUMN "mux_clip_asset_id" text;--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_mux_clip_asset_id_key" UNIQUE("mux_clip_asset_id");--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_clip_check" CHECK (("media"."clip_start_seconds" IS NULL) = ("media"."clip_end_seconds" IS NULL)
        AND ("media"."clip_start_seconds" IS NULL OR ("media"."purpose" = 'listing_video'
          AND "media"."clip_start_seconds" >= 0
          AND "media"."clip_end_seconds" - "media"."clip_start_seconds" BETWEEN 4.999 AND 10.001)));--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_clip_asset_check" CHECK (("media"."mux_clip_asset_id" IS NULL OR "media"."clip_start_seconds" IS NOT NULL)
        AND ("media"."status" <> 'ready' OR "media"."clip_start_seconds" IS NULL OR "media"."mux_clip_asset_id" IS NOT NULL));