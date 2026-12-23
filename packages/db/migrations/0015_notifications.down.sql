-- Rolls back 0015_notifications.sql. Dropping notification_settings drops its trigger.
DROP TABLE "notification_settings";

-- Narrow notifications_type_check back to the Step 13 types. Refuse while rows of the Step 16
-- types exist (delete them first): they would violate the old constraint.
DO $$
BEGIN
	IF EXISTS (
		SELECT 1 FROM notifications
		WHERE type NOT IN ('saved_search.new_matches', 'favorite.price_drop')
	) THEN
		RAISE EXCEPTION 'cannot roll back 0015_notifications: notifications of Step 16 types exist'
			USING ERRCODE = 'object_in_use';
	END IF;
END
$$;
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_type_check";
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_type_check"
	CHECK ("type" IN ('saved_search.new_matches', 'favorite.price_drop'));
