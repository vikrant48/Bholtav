-- Rolls back 0007_media_triggers.sql.
ALTER TABLE listing_media DROP CONSTRAINT listing_media_position_key;
DROP TRIGGER media_set_updated_at ON media;
