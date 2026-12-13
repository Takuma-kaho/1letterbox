// The tables of the data store, as numbered migrations. A migration is never
// changed after it ships. Changes are added as a new migration at the end.
// See docs/04_design/02_internal/01_data_structure.md「3. 表ごとの項目」 and「4. 索引」
//
// Rules from the design: times are milliseconds (INTEGER), yes/no is 1/0,
// JSON is stored as TEXT, and secrets (🔒) are encrypted BLOBs. Columns not
// marked as nullable in the design are NOT NULL. Links between tables are
// declared, but operations keep them consistent on delete.

const V1 = [
  `CREATE TABLE users (
    id TEXT PRIMARY KEY,
    github_login TEXT NOT NULL,
    locale TEXT NOT NULL,
    retention_days INTEGER,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    device_name TEXT NOT NULL,
    last_used_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE TABLE notification_targets (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    label TEXT NOT NULL,
    secret BLOB NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE agents (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    status TEXT NOT NULL,
    suspended_reason TEXT,
    links TEXT NOT NULL,
    auth_mails TEXT NOT NULL,
    daily_send_limit INTEGER NOT NULL,
    send_attachment TEXT NOT NULL,
    last_used_at INTEGER,
    created_at INTEGER NOT NULL,
    revoked_at INTEGER
  )`,
  `CREATE TABLE agent_credentials (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL REFERENCES agents (id),
    method TEXT NOT NULL,
    key_hash TEXT UNIQUE,
    oauth_client_id TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE request_keys (
    agent_id TEXT NOT NULL,
    request_key TEXT NOT NULL,
    operation TEXT NOT NULL,
    result TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (agent_id, request_key)
  )`,
  `CREATE TABLE addresses (
    id TEXT PRIMARY KEY,
    address TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL,
    status TEXT NOT NULL,
    paused_at INTEGER,
    paused_by TEXT,
    deleted_at INTEGER,
    mail_connection_id TEXT REFERENCES mail_connections (id),
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE retired_addresses (
    address_hash TEXT PRIMARY KEY,
    retired_at INTEGER NOT NULL
  )`,
  `CREATE TABLE services (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE service_domains (
    service_id TEXT NOT NULL REFERENCES services (id),
    domain TEXT NOT NULL,
    added_at INTEGER NOT NULL,
    PRIMARY KEY (service_id, domain)
  )`,
  `CREATE TABLE ledger_entries (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL REFERENCES agents (id),
    address_id TEXT NOT NULL REFERENCES addresses (id),
    service_id TEXT REFERENCES services (id),
    source TEXT NOT NULL,
    registered_at INTEGER NOT NULL
  )`,
  `CREATE TABLE mail_connections (
    id TEXT PRIMARY KEY,
    address_id TEXT NOT NULL REFERENCES addresses (id),
    mail_service TEXT NOT NULL,
    forward_address TEXT NOT NULL UNIQUE,
    confirm_code BLOB,
    status TEXT NOT NULL,
    last_received_at INTEGER,
    send_method TEXT,
    send_secret BLOB,
    send_account TEXT,
    send_status TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE view_rules (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL REFERENCES agents (id),
    address_id TEXT REFERENCES addresses (id),
    sender TEXT,
    service_id TEXT REFERENCES services (id),
    mail_kind TEXT,
    origin TEXT NOT NULL,
    origin_id TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE confirm_settings (
    agent_id TEXT NOT NULL REFERENCES agents (id),
    service_id TEXT NOT NULL REFERENCES services (id),
    mode TEXT NOT NULL,
    PRIMARY KEY (agent_id, service_id)
  )`,
  `CREATE TABLE send_rules (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL REFERENCES agents (id),
    scope TEXT NOT NULL,
    address_id TEXT REFERENCES addresses (id),
    recipient TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE personal_senders (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL REFERENCES agents (id),
    address_id TEXT NOT NULL REFERENCES addresses (id),
    allowed_at INTEGER NOT NULL,
    UNIQUE (agent_id, address_id)
  )`,
  `CREATE TABLE sender_kinds (
    id TEXT PRIMARY KEY,
    sender TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL
  )`,
  `CREATE TABLE mails (
    id TEXT PRIMARY KEY,
    address_id TEXT NOT NULL REFERENCES addresses (id),
    from_address TEXT NOT NULL,
    sender_verified INTEGER NOT NULL,
    subject TEXT NOT NULL,
    agent_text TEXT NOT NULL,
    raw_key TEXT NOT NULL,
    message_id TEXT,
    in_reply_to TEXT,
    "references" TEXT,
    reply_to_outgoing_id TEXT REFERENCES outgoing_mails (id),
    kind TEXT NOT NULL,
    status TEXT NOT NULL,
    quarantine_reason TEXT,
    hidden_from_agents INTEGER NOT NULL,
    received_at INTEGER NOT NULL,
    delete_at INTEGER
  )`,
  `CREATE TABLE held_mails (
    id TEXT PRIMARY KEY,
    mail_connection_id TEXT NOT NULL REFERENCES mail_connections (id),
    from_address TEXT NOT NULL,
    subject TEXT NOT NULL,
    raw_key TEXT NOT NULL,
    received_at INTEGER NOT NULL,
    delete_at INTEGER NOT NULL
  )`,
  `CREATE TABLE attachments (
    id TEXT PRIMARY KEY,
    mail_id TEXT NOT NULL REFERENCES mails (id),
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    size INTEGER NOT NULL,
    content_key TEXT NOT NULL
  )`,
  `CREATE TABLE codes (
    id TEXT PRIMARY KEY,
    mail_id TEXT NOT NULL REFERENCES mails (id),
    address_id TEXT NOT NULL REFERENCES addresses (id),
    service_id TEXT REFERENCES services (id),
    kind TEXT NOT NULL,
    value BLOB NOT NULL,
    status TEXT NOT NULL,
    received_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE TABLE approval_requests (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL REFERENCES agents (id),
    kind TEXT NOT NULL,
    target_id TEXT,
    operation TEXT,
    operation_input TEXT,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    decided_at INTEGER
  )`,
  `CREATE TABLE waits (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL REFERENCES agents (id),
    tool TEXT NOT NULL,
    input TEXT NOT NULL,
    status TEXT NOT NULL,
    approval_id TEXT REFERENCES approval_requests (id),
    result TEXT,
    started_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE TABLE outgoing_mails (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL REFERENCES agents (id),
    from_address_id TEXT NOT NULL REFERENCES addresses (id),
    "to" TEXT NOT NULL,
    cc TEXT NOT NULL,
    recipient_count INTEGER NOT NULL,
    subject TEXT NOT NULL,
    body TEXT NOT NULL,
    message_id TEXT NOT NULL,
    reply_to_mail_id TEXT REFERENCES mails (id),
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    sent_at INTEGER,
    delete_at INTEGER
  )`,
  `CREATE TABLE outgoing_attachments (
    id TEXT PRIMARY KEY,
    outgoing_mail_id TEXT NOT NULL REFERENCES outgoing_mails (id),
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    size INTEGER NOT NULL,
    content_key TEXT NOT NULL
  )`,
  `CREATE TABLE audit_logs (
    id TEXT PRIMARY KEY,
    at INTEGER NOT NULL,
    actor TEXT NOT NULL,
    agent_id TEXT,
    "action" TEXT NOT NULL,
    result TEXT NOT NULL,
    target_id TEXT
  )`,

  // Indexes from the design (4).
  `CREATE INDEX agent_credentials_by_oauth_client ON agent_credentials (oauth_client_id)`,
  `CREATE INDEX service_domains_by_domain ON service_domains (domain)`,
  `CREATE INDEX ledger_entries_by_address ON ledger_entries (address_id)`,
  `CREATE INDEX ledger_entries_by_agent ON ledger_entries (agent_id)`,
  `CREATE INDEX ledger_entries_by_service ON ledger_entries (service_id)`,
  `CREATE INDEX view_rules_by_agent ON view_rules (agent_id)`,
  `CREATE INDEX mails_by_address ON mails (address_id, received_at)`,
  `CREATE INDEX mails_by_message_id ON mails (message_id)`,
  `CREATE INDEX mails_by_from ON mails (from_address)`,
  `CREATE INDEX mails_by_delete_at ON mails (delete_at)`,
  `CREATE INDEX codes_by_address ON codes (address_id, received_at)`,
  `CREATE INDEX codes_by_expires_at ON codes (expires_at)`,
  `CREATE INDEX approval_requests_by_status ON approval_requests (status, expires_at)`,
  `CREATE INDEX approval_requests_by_agent ON approval_requests (agent_id)`,
  `CREATE INDEX waits_by_agent ON waits (agent_id, status)`,
  `CREATE INDEX waits_by_expires_at ON waits (expires_at)`,
  `CREATE INDEX outgoing_mails_by_agent ON outgoing_mails (agent_id, sent_at)`,
  `CREATE INDEX outgoing_mails_by_message_id ON outgoing_mails (message_id)`,
  `CREATE INDEX outgoing_mails_by_from ON outgoing_mails (from_address_id, sent_at)`,
  `CREATE INDEX audit_logs_by_at ON audit_logs (at)`,
  `CREATE INDEX audit_logs_by_agent ON audit_logs (agent_id, at)`,

  // Rules of "only one row" from the design (3-12).
  `CREATE UNIQUE INDEX ledger_entries_one_issued ON ledger_entries (address_id) WHERE source = 'issued'`,
  `CREATE UNIQUE INDEX ledger_entries_one_per_service ON ledger_entries (address_id, service_id)`,
];

// The tool an audit log row is about, so the log shows which tool was used.
const V2 = [`ALTER TABLE audit_logs ADD COLUMN operation TEXT`];

// Personal mail is no longer held: every forwarded mail is taken in, and view
// rules decide which agents may read it. Several agents may then register the
// same service on one personal address, so the ledger keeps one row per agent.
const V3 = [
  `DROP TABLE held_mails`,
  `DROP INDEX ledger_entries_one_per_service`,
  `CREATE UNIQUE INDEX ledger_entries_one_per_agent_service ON ledger_entries (agent_id, address_id, service_id)`,
];

// Suspicious mail is labeled with reasons (a JSON list) instead of being
// quarantined. Null means no label.
const V4 = [`ALTER TABLE mails ADD COLUMN risk TEXT`];

// Mail quarantined by the old check stage kept its reason (phishing or
// prompt_injection), which is no longer a known value, so the mail could not
// be read. Most of it was quarantined only because the model failed, so it
// gets no risk label. It stays quarantined for the user to release or discard.
const V5 = [
  `UPDATE mails SET quarantine_reason = NULL WHERE quarantine_reason IN ('phishing', 'prompt_injection')`,
];

// Custom agent avatar (emoji + palette color or R2 image metadata as JSON).
// Null uses the default provider icon / initials.
const V6 = [`ALTER TABLE agents ADD COLUMN avatar TEXT`];

// Track when the owner first opened a received mail in S11 (null = unread) and
// soft-deletion timestamp on outgoing mails for undoable deletion. Existing
// received mails are marked read at migration time so historical mail does not
// light up unread all at once.
const V7 = [
  `ALTER TABLE mails ADD COLUMN owner_read_at INTEGER`,
  `UPDATE mails SET owner_read_at = received_at WHERE owner_read_at IS NULL`,
  `ALTER TABLE outgoing_mails ADD COLUMN deleted_at INTEGER`,
];

// Lightweight key-value state for non-user operational metadata such as the
// daily upstream release check (I07). Excluded from FL2 exports.
const V8 = [
  `CREATE TABLE app_state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
];

// v2: how received attachments are given to agents. A rule is per agent and
// sender (an address or @domain). A received file that must never be given
// (an executable, or content that does not match its name) is marked when
// stored. Files stored before this are not checked yet (checked = 0): they
// are checked when an agent asks for them, before anything is given.
const V9 = [
  `CREATE TABLE attachment_rules (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL REFERENCES agents (id),
    sender TEXT NOT NULL,
    mode TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE UNIQUE INDEX attachment_rules_one_per_sender ON attachment_rules (agent_id, sender)`,
  `ALTER TABLE attachments ADD COLUMN blocked TEXT`,
  `ALTER TABLE attachments ADD COLUMN checked INTEGER NOT NULL DEFAULT 0`,
];

// v2.1: the user can take a revoked agent off the home list. The row stays,
// so the history still shows its name.
const V10 = [`ALTER TABLE agents ADD COLUMN hidden_at INTEGER`];

// The app an OAuth connection came from: its name to show, and the key that
// tells whether two connections came from the same app. And the consent
// page the connection was allowed on, with where it sent the browser, so
// the same decision sent twice makes one connection and goes back the same
// way.
const V11 = [
  `ALTER TABLE agent_credentials ADD COLUMN app_name TEXT`,
  `ALTER TABLE agent_credentials ADD COLUMN app_key TEXT`,
  `ALTER TABLE agent_credentials ADD COLUMN consent_hash TEXT`,
  `ALTER TABLE agent_credentials ADD COLUMN consent_redirect TEXT`,
  `CREATE UNIQUE INDEX agent_credentials_by_consent ON agent_credentials (consent_hash)`,
];

/** Migrations in order. The store applies the ones it has not applied yet. */
// The user's own name and icon on the screen. Null name shows the GitHub
// login; null icon shows the name's first letter.
const V12 = [
  `ALTER TABLE users ADD COLUMN display_name TEXT`,
  `ALTER TABLE users ADD COLUMN avatar TEXT`,
];

export const MIGRATIONS: readonly (readonly string[])[] = [
  V1,
  V2,
  V3,
  V4,
  V5,
  V6,
  V7,
  V8,
  V9,
  V10,
  V11,
  V12,
];
