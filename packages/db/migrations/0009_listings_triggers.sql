-- Written by hand (drizzle-kit --custom): behaviour the Drizzle schema cannot express.
-- Rolled back by 0009_listings_triggers.down.sql.

-- Keep updated_at current on every UPDATE, except one that only adds views (the worker writes
-- view counts in batches; that is not a change to the listing). approx_location is left out of the
-- comparison: generated columns are not computed yet in a BEFORE trigger (it follows location).
CREATE FUNCTION listings_set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	IF NEW.view_count IS DISTINCT FROM OLD.view_count
		AND (to_jsonb(NEW) - ARRAY['view_count', 'updated_at', 'approx_location'])
			= (to_jsonb(OLD) - ARRAY['view_count', 'updated_at', 'approx_location'])
	THEN
		RETURN NEW;
	END IF;
	NEW.updated_at := now();
	RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER listings_set_updated_at BEFORE UPDATE ON listings
	FOR EACH ROW EXECUTE FUNCTION listings_set_updated_at();
--> statement-breakpoint

-- The listing lifecycle, enforced whatever the code does:
--   draft → pending_review → active | rejected;  rejected → pending_review (published again)
--   active → reserved | sold | expired;  reserved → active | sold;  expired → active (renewed)
--   any published listing → archived (deleted by the seller) | removed (taken down)
-- A listing is always created as a draft, and never changes seller.
CREATE FUNCTION listings_check_status_transition() RETURNS trigger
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
		('sold', 'archived')
	) THEN
		RETURN NEW;
	END IF;
	RAISE EXCEPTION 'listing % cannot go from % to %', OLD.id, OLD.status, NEW.status
		USING ERRCODE = 'check_violation', CONSTRAINT = 'listings_status_transition_check';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER listings_check_status_transition BEFORE INSERT OR UPDATE ON listings
	FOR EACH ROW EXECUTE FUNCTION listings_check_status_transition();
--> statement-breakpoint

-- A listing shows only its seller's own listing photos and video.
CREATE FUNCTION listing_media_check_owner() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM listings l JOIN media m ON m.id = NEW.media_id
		WHERE l.id = NEW.listing_id AND m.owner_id = l.seller_id
			AND m.purpose IN ('listing_photo', 'listing_video')
	) THEN
		RAISE EXCEPTION 'media % is not a listing photo or video of the seller of listing %',
			NEW.media_id, NEW.listing_id
			USING ERRCODE = 'check_violation', CONSTRAINT = 'listing_media_owner_check';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER listing_media_check_owner BEFORE INSERT OR UPDATE ON listing_media
	FOR EACH ROW EXECUTE FUNCTION listing_media_check_owner();
