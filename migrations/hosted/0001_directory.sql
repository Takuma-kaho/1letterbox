-- Only for the hosted D1 database. Self-hosted installations use no D1.
CREATE TABLE accounts (user_id TEXT PRIMARY KEY NOT NULL, status TEXT NOT NULL CHECK(status IN ('active','suspended','closed')));
CREATE TABLE access_routes (kind TEXT NOT NULL, lookup TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES accounts(user_id), expires_at INTEGER, PRIMARY KEY(kind,lookup));
CREATE INDEX owner_routes ON access_routes(user_id);
