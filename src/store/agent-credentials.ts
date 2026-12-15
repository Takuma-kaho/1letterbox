// The agent_credentials table: which agent a key or an OAuth connection
// belongs to. OAuth tokens themselves are kept by the OAuth library in KV,
// and carry the ID of their row here. Keys are kept only as hashes.
// See docs/04_design/02_internal/01_data_structure.md「3-5. `agent_credentials`」
import { z } from "zod";
import { CREDENTIAL_METHODS, type CredentialMethod } from "../shared/codes";
import { AgentId, CredentialId } from "../shared/ids";
import type { Db } from "./db";

export const CredentialRow = z.object({
  id: CredentialId,
  agent_id: AgentId,
  method: z.enum(CREDENTIAL_METHODS),
  key_hash: z.string().nullable(),
  /**
   * Set only on OAuth connections made before each one had its own row ID in
   * its tokens. Their tokens carry the client ID instead.
   */
  oauth_client_id: z.string().nullable(),
  /** For an OAuth connection: the name its app gave. */
  app_name: z.string().nullable(),
  /** For an OAuth connection: what tells whether two came from the same app. */
  app_key: z.string().nullable(),
  /**
   * For an OAuth connection: the hash of the one-time handle of the consent
   * page it was allowed on.
   */
  consent_hash: z.string().nullable(),
  created_at: z.number().int(),
});
export type CredentialRow = z.infer<typeof CredentialRow>;

export function insertCredential(db: Db, row: CredentialRow): void {
  db.run(
    "INSERT INTO agent_credentials (id, agent_id, method, key_hash, oauth_client_id, app_name, app_key, consent_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    row.id,
    row.agent_id,
    row.method,
    row.key_hash,
    row.oauth_client_id,
    row.app_name,
    row.app_key,
    row.consent_hash,
    row.created_at,
  );
}

export function findCredentialByKeyHash(
  db: Db,
  keyHash: string,
): CredentialRow | null {
  return db.first(
    CredentialRow,
    "SELECT * FROM agent_credentials WHERE method = 'key' AND key_hash = ?",
    keyHash,
  );
}

/** An OAuth connection, by the row ID its tokens carry. */
export function findOauthCredential(
  db: Db,
  id: CredentialId,
): CredentialRow | null {
  return db.first(
    CredentialRow,
    "SELECT * FROM agent_credentials WHERE method = 'oauth' AND id = ?",
    id,
  );
}

/** The OAuth connection allowed on a consent page, by its handle's hash. */
export function findCredentialByConsentHash(
  db: Db,
  consentHash: string,
): CredentialRow | null {
  return db.first(
    CredentialRow,
    "SELECT * FROM agent_credentials WHERE method = 'oauth' AND consent_hash = ?",
    consentHash,
  );
}

/**
 * The newest credential for an OAuth client, for tokens issued before each
 * connection had its own row ID. A client that was revoked and allowed again
 * has a newer row for its new agent.
 */
export function findCredentialByOauthClientId(
  db: Db,
  clientId: string,
): CredentialRow | null {
  return db.first(
    CredentialRow,
    "SELECT * FROM agent_credentials WHERE method = 'oauth' AND oauth_client_id = ? ORDER BY created_at DESC, id DESC LIMIT 1",
    clientId,
  );
}

/** The app of the agent's newest OAuth connection, or null if it has none. */
export function oauthAppOf(
  db: Db,
  agentId: AgentId,
): { app_name: string | null; app_key: string | null } | null {
  return db.first(
    z.object({
      app_name: z.string().nullable(),
      app_key: z.string().nullable(),
    }),
    "SELECT app_name, app_key FROM agent_credentials WHERE agent_id = ? AND method = 'oauth' ORDER BY created_at DESC, id DESC LIMIT 1",
    agentId,
  );
}

/** Older OAuth connections whose app is not known yet. */
export function listCredentialsWithoutApp(
  db: Db,
): { id: CredentialId; oauth_client_id: string }[] {
  return db.all(
    z.object({ id: CredentialId, oauth_client_id: z.string() }),
    "SELECT id, oauth_client_id FROM agent_credentials WHERE method = 'oauth' AND app_key IS NULL AND oauth_client_id IS NOT NULL",
  );
}

/** Record the app of an OAuth connection. */
export function setCredentialApp(
  db: Db,
  id: CredentialId,
  app: { app_name: string; app_key: string },
): void {
  db.run(
    "UPDATE agent_credentials SET app_name = ?, app_key = ? WHERE id = ? AND method = 'oauth'",
    app.app_name,
    app.app_key,
    id,
  );
}

/** The agent's credential method (falls back to "key" after revocation clears credentials). */
export function credentialMethodOf(db: Db, agentId: AgentId): CredentialMethod {
  return (
    db.first(
      z.object({ method: z.enum(CREDENTIAL_METHODS) }),
      "SELECT method FROM agent_credentials WHERE agent_id = ? ORDER BY created_at DESC, id DESC LIMIT 1",
      agentId,
    )?.method ?? "key"
  );
}

export function discardOauthCredential(
  db: Db,
  id: CredentialId,
  consent: string,
) {
  db.run(
    "DELETE FROM agent_credentials WHERE id=? AND method='oauth' AND consent_hash=?",
    id,
    consent,
  );
}

export function deleteCredentialsByAgent(db: Db, agentId: AgentId): void {
  db.run("DELETE FROM agent_credentials WHERE agent_id = ?", agentId);
}

/**
 * Delete the agent's OAuth credentials made before the given one. Its keys,
 * and any connection allowed after it, stay.
 */
export function deleteOlderOauthCredentials(
  db: Db,
  agentId: AgentId,
  newer: CredentialId,
): number {
  return db.run(
    "DELETE FROM agent_credentials WHERE agent_id = ? AND method = 'oauth' AND rowid < (SELECT rowid FROM agent_credentials WHERE id = ?)",
    agentId,
    newer,
  );
}

/**
 * Where the consent page sent the browser after allowing a connection (the
 * client's redirect with its code), or null once the code was used.
 */
export function setConsentRedirect(
  db: Db,
  id: CredentialId,
  redirect: string | null,
): void {
  db.run(
    "UPDATE agent_credentials SET consent_redirect = ? WHERE id = ? AND method = 'oauth'",
    redirect,
    id,
  );
}

/** The redirect recorded for the connection allowed on a consent page. */
export function findConsentRedirect(
  db: Db,
  consentHash: string,
): { consent_redirect: string | null; created_at: number } | null {
  return db.first(
    z.object({
      consent_redirect: z.string().nullable(),
      created_at: z.number(),
    }),
    "SELECT consent_redirect, created_at FROM agent_credentials WHERE method = 'oauth' AND consent_hash = ?",
    consentHash,
  );
}
