-- Rolls back 0011_favorites_alerts.sql. Dropping the partitioned notifications table drops all of
-- its partitions (monthly ones created since by the maintenance job included); dropping
-- saved_searches drops its trigger.
DROP TABLE "notifications";
DROP TABLE "recently_viewed";
DROP TABLE "saved_search_matches";
DROP TABLE "saved_searches";
DROP TABLE "favorites";
