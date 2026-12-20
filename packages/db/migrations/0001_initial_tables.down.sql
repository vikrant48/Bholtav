-- Rolls back 0001_initial_tables.sql. Dropping a partitioned table drops its partitions.
DROP TABLE outbox_events;
DROP TABLE idempotency_keys;
DROP TABLE audit_logs;
DROP TABLE refresh_tokens;
DROP TABLE devices;
DROP TABLE profiles;
DROP TABLE users;
DROP TYPE user_role;
DROP TYPE token_revocation_reason;
DROP TYPE idempotency_status;
DROP TYPE device_platform;
DROP TYPE audit_actor_type;
DROP TYPE account_status;
