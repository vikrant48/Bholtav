-- Extensions and helper functions used by every later migration.
-- Written by hand (drizzle-kit --custom); rolled back by 0000_extensions_and_functions.down.sql.

-- Extensions this migration creates are recorded, so the rollback drops exactly those and leaves
-- any that existed before (e.g. the postgis/postgis image pre-installs PostGIS).
CREATE TABLE migration_created_extensions (
	name text PRIMARY KEY
);
--> statement-breakpoint
DO $$
DECLARE
	extension_name text;
BEGIN
	FOREACH extension_name IN ARRAY ARRAY['postgis', 'citext'] LOOP
		IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = extension_name) THEN
			EXECUTE format('CREATE EXTENSION %I', extension_name);
			INSERT INTO migration_created_extensions (name) VALUES (extension_name);
		END IF;
	END LOOP;
END
$$;
--> statement-breakpoint

-- Time-ordered UUID (RFC 9562 version 7): 48-bit Unix time in ms + random bits. Index-friendly
-- primary keys. PostgreSQL 18 has uuidv7() built in; this is for PostgreSQL 16.
CREATE FUNCTION uuid_generate_v7() RETURNS uuid
LANGUAGE sql VOLATILE PARALLEL SAFE
AS $$
	SELECT encode(
		set_bit(
			set_bit(
				overlay(
					uuid_send(gen_random_uuid())
					PLACING substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
					FROM 1 FOR 6
				),
				52, 1
			),
			53, 1
		),
		'hex'
	)::uuid
$$;
--> statement-breakpoint

-- BEFORE UPDATE trigger function: keeps updated_at current.
CREATE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	NEW.updated_at := now();
	RETURN NEW;
END
$$;
--> statement-breakpoint

-- BEFORE UPDATE OR DELETE trigger function for append-only tables (audit_logs).
CREATE FUNCTION reject_append_only_change() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP
		USING ERRCODE = 'insufficient_privilege';
END
$$;
--> statement-breakpoint

-- Creates the monthly partitions of a table partitioned BY RANGE on a timestamptz column, for the
-- current UTC month and the next `months_ahead` months: <table>_pYYYYMM. Safe to run repeatedly
-- and concurrently. Returns how many partitions it created. Fails (by design) if the table's
-- default partition already holds rows for a month being created: move them first.
CREATE FUNCTION ensure_monthly_partitions(parent regclass, months_ahead integer) RETURNS integer
LANGUAGE plpgsql
AS $$
DECLARE
	parent_schema text;
	parent_name text;
	month_index integer;
	month_start timestamp;
	partition_name text;
	created integer := 0;
BEGIN
	IF months_ahead IS NULL OR months_ahead < 0 OR months_ahead > 24 THEN
		RAISE EXCEPTION 'months_ahead must be between 0 and 24, got %', months_ahead;
	END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_partitioned_table WHERE partrelid = parent) THEN
		RAISE EXCEPTION '% is not a partitioned table', parent;
	END IF;
	SELECT n.nspname, c.relname INTO parent_schema, parent_name
	FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
	WHERE c.oid = parent;

	-- Serialise concurrent callers for the same table (several worker instances).
	PERFORM pg_advisory_xact_lock(hashtext('ensure_monthly_partitions:' || parent::text));

	FOR month_index IN 0..months_ahead LOOP
		month_start := date_trunc('month', now() AT TIME ZONE 'UTC') + make_interval(months => month_index);
		partition_name := parent_name || '_p' || to_char(month_start, 'YYYYMM');
		IF to_regclass(format('%I.%I', parent_schema, partition_name)) IS NULL THEN
			EXECUTE format(
				'CREATE TABLE %I.%I PARTITION OF %I.%I FOR VALUES FROM (%L) TO (%L)',
				parent_schema, partition_name, parent_schema, parent_name,
				month_start AT TIME ZONE 'UTC',
				(month_start + interval '1 month') AT TIME ZONE 'UTC'
			);
			created := created + 1;
		END IF;
	END LOOP;
	RETURN created;
END
$$;
