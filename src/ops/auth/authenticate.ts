// Step 1 of the common request flow: who is calling.
// MCP: an OAuth connection or a key (compared as a hash). The screen API: the
// login cookie, and the call must come from the app's own site.
// See docs/04_design/02_internal/00_internal_design.md「5. リクエストの共通の流れ」 and
// docs/04_design/01_external/07_security.md「4. 主体認証」
import { sha256Hex } from "../../shared/crypto";
import { findAgent, type AgentRow } from "../../store/agents";
import {
  findCredentialByKeyHash,
  findCredentialByOauthClientId,
  findOauthCredential,
} from "../../store/agent-credentials";
import type { Db } from "../../store/db";
import { findSessionByTokenHash } from "../../store/sessions";
import type { AgentActor, UserActor } from "../core/operation";
import type { CredentialId } from "../../shared/ids";
import type { OperationCall } from "../core/run-operation";

export type Authenticated =
  | {
      kind: "agent";
      actor: AgentActor & { credential_id: CredentialId };
      agent: AgentRow;
    }
  | { kind: "user"; actor: UserActor }
  | { kind: "unauthorized" }
  | { kind: "forbidden" };

/** Hash the secret the caller sent. Done before the transaction, because hashing waits. */
export async function hashCallSecret(
  call: OperationCall,
): Promise<string | null> {
  if (call.channel === "mcp")
    return call.credential.method === "key"
      ? sha256Hex(call.credential.key)
      : null;
  return call.session_token === null ? null : sha256Hex(call.session_token);
}

export function authenticate(
  db: Db,
  call: OperationCall,
  secretHash: string | null,
  now: number,
): Authenticated {
  if (call.channel === "mcp") {
    const credential =
      call.credential.method === "key"
        ? secretHash === null
          ? null
          : findCredentialByKeyHash(db, secretHash)
        : "credential_id" in call.credential
          ? findOauthCredential(db, call.credential.credential_id)
          : findCredentialByOauthClientId(db, call.credential.client_id);
    if (credential === null) return { kind: "unauthorized" };
    const agent = findAgent(db, credential.agent_id);
    // A revoked connection is the same as an unknown one.
    if (agent === null || agent.status === "revoked")
      return { kind: "unauthorized" };
    return {
      kind: "agent",
      actor: {
        type: "agent",
        agent_id: agent.id,
        credential_id: credential.id,
      },
      agent,
    };
  }

  // A call made by another site with the user's cookie is refused before the
  // cookie is looked at.
  if (call.origin !== call.host_origin) return { kind: "forbidden" };
  if (secretHash === null) return { kind: "unauthorized" };
  const session = findSessionByTokenHash(db, secretHash);
  if (session === null || session.expires_at <= now)
    return { kind: "unauthorized" };
  return {
    kind: "user",
    actor: { type: "user", session_id: session.id, origin: call.host_origin },
  };
}
