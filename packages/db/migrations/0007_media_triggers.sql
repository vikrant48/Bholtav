-- Written by hand (drizzle-kit --custom): behaviour the Drizzle schema cannot express.
-- Rolled back by 0007_media_triggers.down.sql.

-- Keep updated_at current on every UPDATE.
CREATE TRIGGER media_set_updated_at BEFORE UPDATE ON media
	FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint

-- One media item per position in a listing. Deferred to the end of the transaction, so photos can
-- be reordered (positions swapped) in one transaction.
ALTER TABLE listing_media ADD CONSTRAINT listing_media_position_key UNIQUE (listing_id, position)
	DEFERRABLE INITIALLY DEFERRED;
