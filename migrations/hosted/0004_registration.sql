-- No email, identity subject or browser secret appears in the routing index.
CREATE TABLE identities (lookup TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL UNIQUE, accepted_at INTEGER NOT NULL, revision TEXT NOT NULL, plan TEXT NOT NULL);
CREATE TABLE auth_steps (lookup TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX step_expiry ON auth_steps(expires_at);
CREATE TABLE auth_limits (bucket TEXT PRIMARY KEY NOT NULL, attempts INTEGER NOT NULL, expires_at INTEGER NOT NULL);
