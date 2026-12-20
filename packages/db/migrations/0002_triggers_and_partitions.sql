-- Written by hand (drizzle-kit --custom): behaviour the Drizzle schema cannot express.
-- Rolled back by 0002_triggers_and_partitions.down.sql.

-- Keep updated_at current on every UPDATE.
CREATE TRIGGER users_set_updated_at BEFORE UPDATE ON users
	FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER profiles_set_updated_at BEFORE UPDATE ON profiles
	FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint

-- audit_logs is append-only. Retention works by dropping whole monthly partitions.
CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON audit_logs
	FOR EACH ROW EXECUTE FUNCTION reject_append_only_change();
--> statement-breakpoint

-- Rows outside every monthly partition land here instead of failing. The worker's maintenance job
-- keeps months created ahead, so this stays empty; the job reports it if it is not.
CREATE TABLE audit_logs_default PARTITION OF audit_logs DEFAULT;
--> statement-breakpoint
SELECT ensure_monthly_partitions('audit_logs', 3);
