// The agent_credentials table: which agent a key or an OAuth connection
// belongs to. OAuth tokens themselves are kept by the OAuth library in KV.
// Keys are kept only as hashes.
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
  oauth_client_id: z.string().nullable(),
  created_at: z.number().int(),
});
export type CredentialRow = z.infer<typeof CredentialRow>;

export function insertCredential(db: Db, row: CredentialRow): void {
  db.run(
    "INSERT INTO agent_credentials (id, agent_id, method, key_hash, oauth_client_id, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    row.id,
    row.agent_id,
    row.method,
    row.key_hash,
    row.oauth_client_id,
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

/**
 * The newest credential for an OAuth client. A client that was revoked and
 * allowed again has a newer row for its new agent.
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

export function deleteCredentialsByAgent(db: Db, agentId: AgentId): void {
  db.run("DELETE FROM agent_credentials WHERE agent_id = ?", agentId);
}

/** Delete an agent's OAuth credentials only. Its keys stay. */
export function deleteOauthCredentialsByAgent(db: Db, agentId: AgentId): void {
  db.run(
    "DELETE FROM agent_credentials WHERE agent_id = ? AND method = 'oauth'",
    agentId,
  );
}

/** Delete every credential of an OAuth client, whichever agent it was for. */
export function deleteCredentialsByOauthClientId(
  db: Db,
  clientId: string,
): void {
  db.run(
    "DELETE FROM agent_credentials WHERE method = 'oauth' AND oauth_client_id = ?",
    clientId,
  );
}
