-- Rolls back 0014_offers.sql. Dropping a table drops its triggers and indexes; offers and
-- negotiations reference each other, so they are dropped together.
DROP TABLE "reservations";
DROP TABLE "offers", "negotiations";
DROP TABLE "marketplace_settings";
DROP FUNCTION reservations_check_transition();
DROP FUNCTION offers_check_transition();
DROP FUNCTION negotiations_check_transition();
DROP FUNCTION negotiations_check_members();
DROP FUNCTION marketplace_settings_keep_row();
