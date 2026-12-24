-- Rolls back 0019_admin.sql. Dropping a table drops its triggers and indexes.
-- Refuses while rows use the new values (they would violate the narrowed constraints or enums):
-- banned accounts, orders cancelled by support, tickets resolved with a meetup outcome, cases
-- resolved with a ban, and payout notifications. Fix or delete those rows first.
-- Admin panel sessions (devices with platform 'admin', and their refresh tokens by cascade) are
-- deleted: they are only sign-ins and cannot exist without the 'admin' platform.
-- Suspension end dates are dropped (suspensions then last until lifted).
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM users WHERE status::text = 'banned' OR banned_at IS NOT NULL) THEN
		RAISE EXCEPTION 'cannot roll back 0019_admin: banned accounts exist'
			USING ERRCODE = 'object_in_use';
	END IF;
	IF EXISTS (SELECT 1 FROM orders WHERE cancel_reason = 'support') THEN
		RAISE EXCEPTION 'cannot roll back 0019_admin: orders cancelled by support exist'
			USING ERRCODE = 'object_in_use';
	END IF;
	IF EXISTS (
		SELECT 1 FROM support_tickets WHERE status IN ('resolved_complete', 'resolved_cancel')
	) THEN
		RAISE EXCEPTION 'cannot roll back 0019_admin: tickets resolved with a meetup outcome exist'
			USING ERRCODE = 'object_in_use';
	END IF;
	IF EXISTS (SELECT 1 FROM moderation_cases WHERE resolution = 'banned') THEN
		RAISE EXCEPTION 'cannot roll back 0019_admin: cases resolved with a ban exist'
			USING ERRCODE = 'object_in_use';
	END IF;
	IF EXISTS (
		SELECT 1 FROM notifications WHERE type IN ('payout.activated', 'payout.needs_clarification')
	) THEN
		RAISE EXCEPTION 'cannot roll back 0019_admin: notifications of payout types exist'
			USING ERRCODE = 'object_in_use';
	END IF;
END
$$;

DROP TRIGGER categories_lock_identity ON categories;
DROP FUNCTION categories_lock_identity();

DROP TABLE "staff_recovery_codes";
DROP TABLE "staff_mfa";

DROP INDEX "users_created_at_idx";
DROP INDEX "users_staff_idx";
DROP INDEX "users_email_prefix_idx";
DROP INDEX "users_phone_suffix_idx";
DROP INDEX "users_suspended_until_idx";
DROP INDEX "profiles_display_name_prefix_idx";
DROP INDEX "audit_logs_action_idx";
DROP INDEX "listings_published_at_idx";
DROP INDEX "negotiations_created_at_idx";
DROP INDEX "orders_created_at_idx";
DROP INDEX "payment_events_failures_idx";
DROP INDEX "seller_payout_accounts_status_created_at_idx";
DROP INDEX "reports_status_created_at_idx";

-- The column is named without the table: notifications is partitioned (see 0015).
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_type_check";
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_type_check"
	CHECK ("type" IN ('saved_search.new_matches', 'favorite.price_drop', 'offer.received',
		'offer.countered', 'offer.accepted', 'offer.declined', 'offer.withdrawn', 'offer.expired',
		'offer.listing_available', 'offer.reservation_ended', 'order.updated', 'review.requested',
		'review.received', 'listing.rejected', 'listing.removed'));

ALTER TABLE "orders" DROP CONSTRAINT "orders_cancelled_check";
ALTER TABLE "orders" ADD CONSTRAINT "orders_cancelled_check" CHECK (("orders"."status" = 'cancelled') = ("orders"."cancelled_at" IS NOT NULL)
        AND ("orders"."status" = 'cancelled') = ("orders"."cancel_reason" IS NOT NULL)
        AND ("orders"."cancel_reason" IS NULL OR "orders"."cancel_reason" IN
          ('buyer', 'seller', 'payment_timeout', 'meetup_timeout', 'reservation_cancelled', 'listing_unavailable')));

ALTER TABLE "support_tickets" DROP CONSTRAINT "support_tickets_status_check";
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_status_check" CHECK ("support_tickets"."status" IN ('open', 'in_review', 'resolved_refund', 'resolved_release', 'closed'));

ALTER TABLE "moderation_cases" DROP CONSTRAINT "moderation_cases_resolution_check";
ALTER TABLE "moderation_cases" ADD CONSTRAINT "moderation_cases_resolution_check" CHECK (("moderation_cases"."status" = 'resolved') = ("moderation_cases"."resolved_at" IS NOT NULL)
        AND ("moderation_cases"."status" = 'resolved') = ("moderation_cases"."resolution" IS NOT NULL)
        AND ("moderation_cases"."resolved_by" IS NULL OR "moderation_cases"."status" = 'resolved')
        AND ("moderation_cases"."resolution" IS NULL OR "moderation_cases"."resolution" IN
          ('approved', 'rejected', 'removed', 'dismissed', 'upheld', 'suspended')));

ALTER TABLE "marketplace_settings" DROP CONSTRAINT "marketplace_settings_listing_active_days_check";
ALTER TABLE "marketplace_settings" DROP CONSTRAINT "marketplace_settings_listing_renew_window_days_check";
ALTER TABLE "marketplace_settings" DROP CONSTRAINT "marketplace_settings_saved_search_alert_window_minutes_check";
ALTER TABLE "marketplace_settings" DROP CONSTRAINT "marketplace_settings_price_drop_alert_min_interval_hours_check";
ALTER TABLE "marketplace_settings" DROP COLUMN "listing_active_days";
ALTER TABLE "marketplace_settings" DROP COLUMN "listing_renew_window_days";
ALTER TABLE "marketplace_settings" DROP COLUMN "saved_search_alert_window_minutes";
ALTER TABLE "marketplace_settings" DROP COLUMN "price_drop_alert_min_interval_hours";

ALTER TABLE "users" DROP CONSTRAINT "users_ban_check";
ALTER TABLE "users" DROP CONSTRAINT "users_suspended_until_check";
ALTER TABLE "users" DROP COLUMN "suspended_until";
ALTER TABLE "users" DROP COLUMN "banned_at";
ALTER TABLE "users" DROP COLUMN "ban_reason";

-- PostgreSQL cannot remove a value from an enum: recreate account_status without 'banned'. The
-- CHECK constraints that compare the status, and the column default, hold constants of the old
-- type, which cannot be compared with (or cast to) the new one: drop them first and re-create them
-- unchanged afterwards (definitions from 0001_initial_tables.sql and 0018_moderation.sql).
ALTER TABLE "users" DROP CONSTRAINT "users_sign_in_method_check";
ALTER TABLE "users" DROP CONSTRAINT "users_deleted_check";
ALTER TABLE "users" DROP CONSTRAINT "users_suspension_check";
ALTER TABLE "users" ALTER COLUMN "status" DROP DEFAULT;
ALTER TYPE "public"."account_status" RENAME TO "account_status_0019_old";
CREATE TYPE "public"."account_status" AS ENUM('active', 'suspended', 'deleted');
ALTER TABLE "users" ALTER COLUMN "status" TYPE "public"."account_status"
	USING "status"::text::"public"."account_status";
DROP TYPE "public"."account_status_0019_old";
ALTER TABLE "users" ALTER COLUMN "status" SET DEFAULT 'active';
ALTER TABLE "users" ADD CONSTRAINT "users_sign_in_method_check" CHECK ("users"."status" = 'deleted' OR num_nonnulls("users"."phone", "users"."email", "users"."google_subject", "users"."apple_subject") > 0);
ALTER TABLE "users" ADD CONSTRAINT "users_deleted_check" CHECK (("users"."status" = 'deleted') = ("users"."deleted_at" IS NOT NULL)
        AND ("users"."status" <> 'deleted' OR num_nonnulls("users"."phone", "users"."email", "users"."password_hash", "users"."google_subject", "users"."apple_subject") = 0));
ALTER TABLE "users" ADD CONSTRAINT "users_suspension_check" CHECK (("users"."suspended_at" IS NULL) = ("users"."suspension_reason" IS NULL)
        AND ("users"."suspended_at" IS NULL OR "users"."status" IN ('suspended', 'deleted'))
        AND ("users"."suspension_reason" IS NULL OR char_length("users"."suspension_reason") BETWEEN 1 AND 2000));

-- device_platform without 'admin' (admin panel sessions deleted first, see above).
DELETE FROM devices WHERE platform::text = 'admin';
ALTER TYPE "public"."device_platform" RENAME TO "device_platform_0019_old";
CREATE TYPE "public"."device_platform" AS ENUM('android', 'ios', 'web');
ALTER TABLE "devices" ALTER COLUMN "platform" TYPE "public"."device_platform"
	USING "platform"::text::"public"."device_platform";
DROP TYPE "public"."device_platform_0019_old";
