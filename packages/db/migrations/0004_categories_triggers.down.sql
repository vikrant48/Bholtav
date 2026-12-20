-- Rolls back 0004_categories_triggers.sql.
DROP TRIGGER categories_check_depth ON categories;
DROP FUNCTION categories_check_depth();
DROP TRIGGER categories_set_updated_at ON categories;
