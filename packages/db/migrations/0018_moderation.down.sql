-- Rolls back 0018_moderation.sql. Dropping a table drops its triggers and indexes.
-- Refuses while rows use the new values (they would violate the narrowed constraints): listings
-- with a moderation reason (or a reason outside `rejected`), reservations cancelled by moderation,
-- and notifications of the listing moderation types. Fix or delete those rows first.
DO $$
BEGIN
	IF EXISTS (
		SELECT 1 FROM listings
		WHERE rejection_reason IS NOT NULL
			AND (status <> 'rejected' OR rejection_reason !~ '^listing\.rejected\.[a-z_]{1,60}$')
	) THEN
		RAISE EXCEPTION 'cannot roll back 0018_moderation: listings with moderation reasons exist'
			USING ERRCODE = 'object_in_use';
	END IF;
	IF EXISTS (SELECT 1 FROM reservations WHERE cancelled_by = 'moderation') THEN
		RAISE EXCEPTION 'cannot roll back 0018_moderation: reservations cancelled by moderation exist'
			USING ERRCODE = 'object_in_use';
	END IF;
	IF EXISTS (
		SELECT 1 FROM notifications WHERE type IN ('listing.rejected', 'listing.removed')
	) THEN
		RAISE EXCEPTION 'cannot roll back 0018_moderation: notifications of listing types exist'
			USING ERRCODE = 'object_in_use';
	END IF;
END
$$;

DROP TABLE "reports";
DROP TABLE "moderation_cases";
DROP TABLE "user_blocks";
DROP TABLE "banned_terms";
DROP TABLE "moderation_settings";

-- Reviews: the trigger of 0017 (only visible_at may change), without the moderation columns.
CREATE OR REPLACE FUNCTION reviews_check_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	IF TG_OP = 'INSERT' THEN
		IF NOT EXISTS (
			SELECT 1 FROM orders o
			WHERE o.id = NEW.order_id AND o.status = 'completed'
				AND ((NEW.reviewer_role = 'buyer'
						AND o.buyer_id = NEW.reviewer_id AND o.seller_id = NEW.reviewee_id)
					OR (NEW.reviewer_role = 'seller'
						AND o.seller_id = NEW.reviewer_id AND o.buyer_id = NEW.reviewee_id))
		) THEN
			RAISE EXCEPTION 'order % is not completed, or user % is not its % rating the other side',
				NEW.order_id, NEW.reviewer_id, NEW.reviewer_role
				USING ERRCODE = 'check_violation', CONSTRAINT = 'reviews_order_check';
		END IF;
		RETURN NEW;
	END IF;

	IF (to_jsonb(NEW) - 'visible_at') <> (to_jsonb(OLD) - 'visible_at')
		OR (OLD.visible_at IS NOT NULL AND NEW.visible_at IS DISTINCT FROM OLD.visible_at)
	THEN
		RAISE EXCEPTION 'review % cannot be changed (only revealed once)', OLD.id
			USING ERRCODE = 'check_violation', CONSTRAINT = 'reviews_immutable_check';
	END IF;
	RETURN NEW;
END;
$$;
DROP INDEX "reviews_reviewee_visible_idx";
ALTER TABLE "reviews" DROP CONSTRAINT "reviews_hidden_check";
ALTER TABLE "reviews" DROP COLUMN "hidden_at";
ALTER TABLE "reviews" DROP COLUMN "hidden_reason";
CREATE INDEX "reviews_reviewee_visible_idx" ON "reviews" USING btree ("reviewee_id","visible_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "reviews"."visible_at" IS NOT NULL;

-- The listing lifecycle of 0016 (no active → pending_review / rejected).
CREATE OR REPLACE FUNCTION listings_check_status_transition() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	IF TG_OP = 'INSERT' THEN
		IF NEW.status <> 'draft' THEN
			RAISE EXCEPTION 'a listing is created as a draft, not %', NEW.status
				USING ERRCODE = 'check_violation', CONSTRAINT = 'listings_status_transition_check';
		END IF;
		RETURN NEW;
	END IF;
	IF NEW.seller_id <> OLD.seller_id THEN
		RAISE EXCEPTION 'listing % cannot change seller', OLD.id
			USING ERRCODE = 'check_violation', CONSTRAINT = 'listings_seller_check';
	END IF;
	IF NEW.status = OLD.status THEN
		RETURN NEW;
	END IF;
	IF (OLD.status::text, NEW.status::text) IN (
		('draft', 'pending_review'),
		('pending_review', 'active'), ('pending_review', 'rejected'),
		('pending_review', 'archived'), ('pending_review', 'removed'),
		('rejected', 'pending_review'), ('rejected', 'archived'), ('rejected', 'removed'),
		('active', 'reserved'), ('active', 'sold'), ('active', 'expired'),
		('active', 'archived'), ('active', 'removed'),
		('reserved', 'active'), ('reserved', 'sold'), ('reserved', 'archived'), ('reserved', 'removed'),
		('expired', 'active'), ('expired', 'archived'), ('expired', 'removed'),
		('sold', 'archived'), ('sold', 'active')
	) THEN
		RETURN NEW;
	END IF;
	RAISE EXCEPTION 'listing % cannot go from % to %', OLD.id, OLD.status, NEW.status
		USING ERRCODE = 'check_violation', CONSTRAINT = 'listings_status_transition_check';
END;
$$;

ALTER TABLE "listings" DROP CONSTRAINT "listings_rejection_reason_check";
ALTER TABLE "listings" ADD CONSTRAINT "listings_rejection_reason_check" CHECK (("listings"."status" = 'rejected') = ("listings"."rejection_reason" IS NOT NULL)
        AND ("listings"."rejection_reason" IS NULL OR "listings"."rejection_reason" ~ '^listing\.rejected\.[a-z_]{1,60}$'));

ALTER TABLE "reservations" DROP CONSTRAINT "reservations_cancelled_by_check";
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_cancelled_by_check" CHECK (("reservations"."status" = 'cancelled') = ("reservations"."cancelled_by" IS NOT NULL)
        AND ("reservations"."cancelled_by" IS NULL OR "reservations"."cancelled_by" IN ('buyer', 'seller')));

ALTER TABLE "media" DROP CONSTRAINT "media_moderation_status_check";
ALTER TABLE "media" DROP CONSTRAINT "media_nsfw_confidence_check";
ALTER TABLE "media" DROP CONSTRAINT "media_moderation_labels_check";
DROP INDEX "media_phash_part0_idx";
DROP INDEX "media_phash_part1_idx";
DROP INDEX "media_phash_part2_idx";
DROP INDEX "media_phash_part3_idx";
ALTER TABLE "media" DROP COLUMN "phash_part0";
ALTER TABLE "media" DROP COLUMN "phash_part1";
ALTER TABLE "media" DROP COLUMN "phash_part2";
ALTER TABLE "media" DROP COLUMN "phash_part3";
ALTER TABLE "media" DROP COLUMN "phash";
ALTER TABLE "media" DROP COLUMN "moderation_status";
ALTER TABLE "media" DROP COLUMN "nsfw_confidence";
ALTER TABLE "media" DROP COLUMN "moderation_labels";
ALTER TABLE "media" DROP COLUMN "moderation_checked_at";

ALTER TABLE "users" DROP CONSTRAINT "users_suspension_check";
ALTER TABLE "users" DROP COLUMN "suspended_at";
ALTER TABLE "users" DROP COLUMN "suspension_reason";

ALTER TABLE "notification_settings" DROP COLUMN "push_listings";

-- The column is named without the table: notifications is partitioned (see 0015).
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_type_check";
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_type_check"
	CHECK ("type" IN ('saved_search.new_matches', 'favorite.price_drop', 'offer.received',
		'offer.countered', 'offer.accepted', 'offer.declined', 'offer.withdrawn', 'offer.expired',
		'offer.listing_available', 'offer.reservation_ended', 'order.updated', 'review.requested',
		'review.received'));
