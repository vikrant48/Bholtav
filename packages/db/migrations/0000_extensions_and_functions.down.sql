-- Rolls back 0000_extensions_and_functions.sql.
DROP FUNCTION ensure_monthly_partitions(regclass, integer);
DROP FUNCTION reject_append_only_change();
DROP FUNCTION set_updated_at();
DROP FUNCTION uuid_generate_v7();

-- Drop only the extensions 0000 created; extensions that existed before stay.
DO $$
DECLARE
	extension_name text;
BEGIN
	FOR extension_name IN SELECT name FROM migration_created_extensions LOOP
		EXECUTE format('DROP EXTENSION %I', extension_name);
	END LOOP;
END
$$;
DROP TABLE migration_created_extensions;
