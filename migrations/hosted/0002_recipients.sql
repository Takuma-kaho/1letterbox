-- One active owner per envelope recipient, including forwarding aliases.
CREATE TABLE address_routes (lookup TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL REFERENCES accounts(user_id), status TEXT NOT NULL CHECK(status IN ('reserved','active')));
