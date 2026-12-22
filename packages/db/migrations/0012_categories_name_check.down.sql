-- Rolls back 0012_categories_name_check.sql: restores the check of 0003_categories.sql (which let a
-- name without an "en" key through).
ALTER TABLE "categories" DROP CONSTRAINT "categories_name_check";
ALTER TABLE "categories" ADD CONSTRAINT "categories_name_check" CHECK (jsonb_typeof("categories"."name") = 'object' AND jsonb_typeof("categories"."name" -> 'en') = 'string');
