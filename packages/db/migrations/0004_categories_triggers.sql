-- Written by hand (drizzle-kit --custom): behaviour the Drizzle schema cannot express.
-- Rolled back by 0004_categories_triggers.down.sql.

-- Keep updated_at current on every UPDATE.
CREATE TRIGGER categories_set_updated_at BEFORE UPDATE ON categories
	FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint

-- Categories have two levels: a parent must be top-level, and a category with sub-categories
-- cannot itself become a sub-category.
CREATE FUNCTION categories_check_depth() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	IF NEW.parent_id IS NULL THEN
		RETURN NEW;
	END IF;
	IF EXISTS (SELECT 1 FROM categories WHERE id = NEW.parent_id AND parent_id IS NOT NULL) THEN
		RAISE EXCEPTION 'category % cannot be the parent of %: it is a sub-category', NEW.parent_id, NEW.id
			USING ERRCODE = 'check_violation', CONSTRAINT = 'categories_depth_check';
	END IF;
	IF EXISTS (SELECT 1 FROM categories WHERE parent_id = NEW.id) THEN
		RAISE EXCEPTION 'category % has sub-categories, so it cannot become one', NEW.id
			USING ERRCODE = 'check_violation', CONSTRAINT = 'categories_depth_check';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER categories_check_depth BEFORE INSERT OR UPDATE OF parent_id ON categories
	FOR EACH ROW EXECUTE FUNCTION categories_check_depth();
