-- Rolls back 0006_drop_profile_avatar_key.sql (the column held no data: avatars were not
-- uploaded before Step 7).
ALTER TABLE "profiles" ADD COLUMN "avatar_key" text;
