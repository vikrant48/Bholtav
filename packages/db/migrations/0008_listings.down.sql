-- Rolls back 0008_listings.sql.
ALTER TABLE "listing_media" DROP CONSTRAINT "listing_media_listing_id_listings_id_fk";
DROP TABLE "listings";
DROP TYPE "listing_status";
DROP TYPE "item_condition";
