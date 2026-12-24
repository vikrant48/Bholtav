-- Rolls back 0017_reviews_trust.sql. Dropping a table drops its triggers and indexes.
-- Narrows notifications_type_check back to the Step 16 types: refuses while rows of the review
-- types exist (delete them first), since they would violate the old constraint.
DO $$
BEGIN
	IF EXISTS (
		SELECT 1 FROM notifications WHERE type IN ('review.requested', 'review.received')
	) THEN
		RAISE EXCEPTION 'cannot roll back 0017_reviews_trust: notifications of review types exist'
			USING ERRCODE = 'object_in_use';
	END IF;
END
$$;
DROP TABLE "user_trust";
DROP TABLE "reviews";
DROP FUNCTION reviews_check_change();

ALTER TABLE "marketplace_settings" DROP CONSTRAINT "marketplace_settings_review_window_days_check";
ALTER TABLE "marketplace_settings" DROP COLUMN "review_window_days";

-- The column is named without the table: notifications is partitioned (see 0015).
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_type_check";
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_type_check"
	CHECK ("type" IN ('saved_search.new_matches', 'favorite.price_drop', 'offer.received',
		'offer.countered', 'offer.accepted', 'offer.declined', 'offer.withdrawn', 'offer.expired',
		'offer.listing_available', 'offer.reservation_ended', 'order.updated'));
