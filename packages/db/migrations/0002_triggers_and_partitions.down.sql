-- Rolls back 0002_triggers_and_partitions.sql: removes every partition of audit_logs (monthly
-- ones created since by the maintenance job included), keeping the partitioned parent table.
DO $$
DECLARE
	partition_name text;
BEGIN
	FOR partition_name IN
		SELECT c.relname
		FROM pg_inherits i
		JOIN pg_class c ON c.oid = i.inhrelid
		WHERE i.inhparent = 'audit_logs'::regclass
	LOOP
		EXECUTE format('DROP TABLE %I', partition_name);
	END LOOP;
END
$$;
DROP TRIGGER audit_logs_append_only ON audit_logs;
DROP TRIGGER profiles_set_updated_at ON profiles;
DROP TRIGGER users_set_updated_at ON users;
