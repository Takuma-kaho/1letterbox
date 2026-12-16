-- Access stops before billing cancellation. Only confirmed closure permits erasure.
CREATE TABLE withdrawals (user_id TEXT PRIMARY KEY NOT NULL REFERENCES accounts(user_id), retry_at INTEGER NOT NULL);
CREATE INDEX withdrawals_due ON withdrawals(retry_at);
