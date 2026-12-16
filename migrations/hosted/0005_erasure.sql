-- No identity or account reference survives in the retired recipient index.
CREATE TABLE retired_recipients (lookup TEXT PRIMARY KEY NOT NULL);
CREATE TABLE erasures (user_id TEXT PRIMARY KEY NOT NULL, retry_at INTEGER NOT NULL);
CREATE INDEX erasures_due ON erasures(retry_at);
