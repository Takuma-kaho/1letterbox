-- Only the current effective snapshot. Billing records stay outside this database.
ALTER TABLE accounts ADD COLUMN limits_json TEXT;
