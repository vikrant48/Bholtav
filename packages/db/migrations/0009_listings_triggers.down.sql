-- Rolls back 0009_listings_triggers.sql.
DROP TRIGGER listing_media_check_owner ON listing_media;
DROP FUNCTION listing_media_check_owner();
DROP TRIGGER listings_check_status_transition ON listings;
DROP FUNCTION listings_check_status_transition();
DROP TRIGGER listings_set_updated_at ON listings;
DROP FUNCTION listings_set_updated_at();
