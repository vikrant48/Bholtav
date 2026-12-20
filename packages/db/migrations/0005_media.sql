CREATE TYPE "public"."media_purpose" AS ENUM('listing_photo', 'listing_video', 'avatar');--> statement-breakpoint
CREATE TYPE "public"."media_status" AS ENUM('pending_upload', 'processing', 'ready', 'failed', 'deleted');--> statement-breakpoint
CREATE TABLE "listing_media" (
	"listing_id" uuid NOT NULL,
	"media_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "listing_media_pkey" PRIMARY KEY("listing_id","media_id"),
	CONSTRAINT "listing_media_media_id_key" UNIQUE("media_id"),
	CONSTRAINT "listing_media_position_check" CHECK ("listing_media"."position" BETWEEN 0 AND 99)
);
--> statement-breakpoint
CREATE TABLE "media" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"owner_id" uuid NOT NULL,
	"purpose" "media_purpose" NOT NULL,
	"status" "media_status" DEFAULT 'pending_upload' NOT NULL,
	"content_type" text NOT NULL,
	"byte_size" integer NOT NULL,
	"storage_key" text,
	"width" integer,
	"height" integer,
	"variants" jsonb,
	"mux_upload_id" text,
	"mux_asset_id" text,
	"mux_playback_id" text,
	"duration_seconds" double precision,
	"failure_reason" text,
	"upload_expires_at" timestamp with time zone NOT NULL,
	"processed_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_mux_upload_id_key" UNIQUE("mux_upload_id"),
	CONSTRAINT "media_mux_asset_id_key" UNIQUE("mux_asset_id"),
	CONSTRAINT "media_byte_size_check" CHECK ("media"."byte_size" > 0),
	CONSTRAINT "media_content_type_check" CHECK ("media"."content_type" ~ '^(image|video)/[a-z0-9.+-]{1,50}$'),
	CONSTRAINT "media_storage_key_check" CHECK (("media"."purpose" = 'listing_video') = ("media"."storage_key" IS NULL)),
	CONSTRAINT "media_ready_check" CHECK ("media"."status" <> 'ready' OR (CASE WHEN "media"."purpose" = 'listing_video'
        THEN "media"."mux_playback_id" IS NOT NULL AND "media"."duration_seconds" IS NOT NULL
        ELSE "media"."variants" IS NOT NULL AND "media"."width" > 0 AND "media"."height" > 0 END)),
	CONSTRAINT "media_failure_reason_check" CHECK (("media"."status" = 'failed') = ("media"."failure_reason" IS NOT NULL)
        AND ("media"."failure_reason" IS NULL OR "media"."failure_reason" ~ '^media\.[a-z_]{1,60}$')),
	CONSTRAINT "media_deleted_check" CHECK (("media"."status" = 'deleted') = ("media"."deleted_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "webhook_events" (
	"provider" text NOT NULL,
	"event_id" text NOT NULL,
	"event_type" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "webhook_events_pkey" PRIMARY KEY("provider","event_id"),
	CONSTRAINT "webhook_events_provider_check" CHECK ("webhook_events"."provider" IN ('mux', 'razorpay')),
	CONSTRAINT "webhook_events_event_id_check" CHECK (char_length("webhook_events"."event_id") BETWEEN 1 AND 200),
	CONSTRAINT "webhook_events_event_type_check" CHECK (char_length("webhook_events"."event_type") BETWEEN 1 AND 200)
);
--> statement-breakpoint
ALTER TABLE "profiles" DROP CONSTRAINT "profiles_avatar_key_check";--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "avatar_media_id" uuid;--> statement-breakpoint
ALTER TABLE "listing_media" ADD CONSTRAINT "listing_media_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "media_owner_id_idx" ON "media" USING btree ("owner_id","status");--> statement-breakpoint
CREATE INDEX "media_pending_upload_idx" ON "media" USING btree ("upload_expires_at") WHERE "media"."status" = 'pending_upload';--> statement-breakpoint
CREATE INDEX "webhook_events_received_at_idx" ON "webhook_events" USING btree ("received_at");--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_avatar_media_id_media_id_fk" FOREIGN KEY ("avatar_media_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;