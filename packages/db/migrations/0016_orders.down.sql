-- Rolls back 0016_orders.sql. Dropping a table drops its triggers and indexes.
-- Refuses while "Buy now" reservations exist (they have no negotiation): delete them first.
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM reservations WHERE negotiation_id IS NULL) THEN
		RAISE EXCEPTION 'cannot roll back 0016_orders: Buy now reservations exist'
			USING ERRCODE = 'object_in_use';
	END IF;
END
$$;
DROP TABLE "support_tickets";
DROP TABLE "payment_events";
DROP TABLE "orders";
DROP TABLE "seller_payout_accounts";
DROP FUNCTION payment_events_append_only();
DROP FUNCTION orders_check_transition();

ALTER TABLE "reservations" DROP CONSTRAINT "reservations_source_check";
ALTER TABLE "reservations" DROP COLUMN "source";
ALTER TABLE "reservations" ALTER COLUMN "negotiation_id" SET NOT NULL;

ALTER TABLE "marketplace_settings" DROP CONSTRAINT "marketplace_settings_handover_days_check";
ALTER TABLE "marketplace_settings" DROP CONSTRAINT "marketplace_settings_meetup_confirm_hours_check";
ALTER TABLE "marketplace_settings" DROP CONSTRAINT "marketplace_settings_meetup_days_check";
ALTER TABLE "marketplace_settings" DROP COLUMN "handover_days";
ALTER TABLE "marketplace_settings" DROP COLUMN "meetup_confirm_hours";
ALTER TABLE "marketplace_settings" DROP COLUMN "meetup_days";

-- The reservation trigger of 0014 (every reservation has a negotiation).
CREATE OR REPLACE FUNCTION reservations_check_transition() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	IF TG_OP = 'INSERT' THEN
		IF NEW.status <> 'active' THEN
			RAISE EXCEPTION 'a reservation is created active, not %', NEW.status
				USING ERRCODE = 'check_violation', CONSTRAINT = 'reservations_status_transition_check';
		END IF;
		IF NOT EXISTS (
			SELECT 1 FROM negotiations n
			WHERE n.id = NEW.negotiation_id AND n.listing_id = NEW.listing_id
				AND n.buyer_id = NEW.buyer_id
		) THEN
			RAISE EXCEPTION 'reservation listing % and buyer % are not those of negotiation %',
				NEW.listing_id, NEW.buyer_id, NEW.negotiation_id
				USING ERRCODE = 'check_violation', CONSTRAINT = 'reservations_negotiation_check';
		END IF;
		RETURN NEW;
	END IF;
	IF OLD.status <> 'active' THEN
		IF to_jsonb(NEW) <> to_jsonb(OLD) THEN
			RAISE EXCEPTION 'reservation % has ended (%)', OLD.id, OLD.status
				USING ERRCODE = 'check_violation', CONSTRAINT = 'reservations_status_transition_check';
		END IF;
		RETURN NEW;
	END IF;
	IF (to_jsonb(NEW) - ARRAY['status', 'cancelled_by', 'ended_at', 'expires_at'])
		<> (to_jsonb(OLD) - ARRAY['status', 'cancelled_by', 'ended_at', 'expires_at'])
	THEN
		RAISE EXCEPTION 'reservation % cannot change its listing, buyer, negotiation or price', OLD.id
			USING ERRCODE = 'check_violation', CONSTRAINT = 'reservations_immutable_check';
	END IF;
	RETURN NEW;
END;
$$;

-- The listing lifecycle of 0009 (no sold → active).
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
		('sold', 'archived')
	) THEN
		RETURN NEW;
	END IF;
	RAISE EXCEPTION 'listing % cannot go from % to %', OLD.id, OLD.status, NEW.status
		USING ERRCODE = 'check_violation', CONSTRAINT = 'listings_status_transition_check';
END;
$$;
