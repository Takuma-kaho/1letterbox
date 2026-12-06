import { describe, expect, it } from "vitest";
import { z } from "zod";
import { FakeClock } from "../../test/helpers/clock";
import { withDb } from "../../test/helpers/db";
import { sha256Hex } from "../shared/crypto";
import { SessionId, newId } from "../shared/ids";
import { findAgent } from "../store/agents";
import { findCredentialByOauthClientId } from "../store/agent-credentials";
import type { Db } from "../store/db";
import { insertSession } from "../store/sessions";
import { AgentId } from "../shared/ids";
import { insertCredential } from "../store/agent-credentials";
import { CredentialId } from "../shared/ids";
import {
  agentName,
  connectAgentInStore,
  reconnectChoicesInStore,
} from "./connect-agent";

const TOKEN = "session-token-0123456789";

async function seedSession(db: Db, expiresAt: number) {
  insertSession(db, {
    id: newId(SessionId),
    token_hash: await sha256Hex(TOKEN),
    device_name: "Test",
    last_used_at: 0,
    expires_at: expiresAt,
  });
}

describe("connectAgentInStore", () => {
  it("refuses without a current login", async () => {
    const clock = new FakeClock();
    const outcome = await withDb(async (db) => {
      await seedSession(db, clock.now());
      return connectAgentInStore(
        { db, clock },
        { session_token: TOKEN, client_id: "c1", client_name: "A" },
      );
    });
    expect(outcome).toEqual({ kind: "unauthorized" });
  });

  it("makes a new agent when the client's agent was revoked", async () => {
    const clock = new FakeClock();
    const [first, second, newest] = await withDb(async (db) => {
      await seedSession(db, clock.now() + 1_000);
      const input = { session_token: TOKEN, client_id: "c1", client_name: "A" };
      const a = await connectAgentInStore({ db, clock }, input);
      if (a.kind === "ok")
        db.run("UPDATE agents SET status = 'revoked' WHERE id = ?", a.agent_id);
      clock.advance(1);
      const b = await connectAgentInStore({ db, clock }, input);
      const credential = findCredentialByOauthClientId(db, "c1");
      return [
        a,
        b,
        credential === null ? null : findAgent(db, credential.agent_id),
      ] as const;
    });
    expect(first.kind).toBe("ok");
    expect(second.kind).toBe("ok");
    if (first.kind === "ok" && second.kind === "ok")
      expect(second.agent_id).not.toBe(first.agent_id);
    expect(newest?.status).toBe("active");
  });
});

describe("agentName", () => {
  it("keeps up to 50 characters, and names a blank client", () => {
    expect(agentName("  Muse  ")).toBe("Muse");
    expect(agentName("あ".repeat(60))).toBe("あ".repeat(50));
    expect(agentName("   ")).toBe("Agent");
  });

  it("reconnects a new client to a picked agent, keeping the agent and cutting off its old OAuth client", async () => {
    const clock = new FakeClock();
    const result = await withDb(async (db) => {
      await seedSession(db, clock.now() + 1_000);
      const first = await connectAgentInStore(
        { db, clock },
        { session_token: TOKEN, client_id: "old", client_name: "Muse" },
      );
      if (first.kind !== "ok") throw new Error("Expected ok.");
      // The agent also has a key; reconnecting over OAuth leaves it.
      insertCredential(db, {
        id: newId(CredentialId),
        agent_id: first.agent_id,
        method: "key",
        key_hash: "hash",
        oauth_client_id: null,
        created_at: clock.now(),
      });
      clock.advance(1);
      const again = await connectAgentInStore(
        { db, clock },
        {
          session_token: TOKEN,
          client_id: "new",
          client_name: "Muse",
          reconnect_agent_id: first.agent_id,
        },
      );
      return {
        first,
        again,
        old: findCredentialByOauthClientId(db, "old"),
        fresh: findCredentialByOauthClientId(db, "new"),
        agents: db.all(z.object({ id: z.string() }), "SELECT id FROM agents"),
        keys: db.all(
          z.object({ n: z.number() }),
          "SELECT COUNT(*) AS n FROM agent_credentials WHERE method = 'key'",
        )[0]?.n,
        logged: db.all(
          z.object({ result: z.string() }),
          "SELECT result FROM audit_logs ORDER BY at",
        ),
      };
    });
    if (result.first.kind !== "ok") throw new Error("Expected ok.");
    expect(result.again).toEqual({
      kind: "ok",
      agent_id: result.first.agent_id,
    });
    expect(result.old).toBeNull();
    expect(result.fresh?.agent_id).toBe(result.first.agent_id);
    expect(result.agents).toHaveLength(1);
    expect(result.keys).toBe(1);
    expect(result.logged.map((r) => r.result)).toEqual([
      "agent_connected",
      "agent_reconnected",
    ]);
  });

  it("refuses to reconnect a revoked or unknown agent, and keeps a suspended one suspended", async () => {
    const clock = new FakeClock();
    const result = await withDb(async (db) => {
      await seedSession(db, clock.now() + 1_000);
      const make = async (clientId: string) => {
        const outcome = await connectAgentInStore(
          { db, clock },
          { session_token: TOKEN, client_id: clientId, client_name: clientId },
        );
        if (outcome.kind !== "ok") throw new Error("Expected ok.");
        return outcome.agent_id;
      };
      const revoked = await make("r");
      const suspended = await make("s");
      db.run("UPDATE agents SET status = 'revoked' WHERE id = ?", revoked);
      db.run(
        "UPDATE agents SET status = 'suspended', suspended_reason = 'anomaly' WHERE id = ?",
        suspended,
      );
      const reconnect = (agentId: AgentId) =>
        connectAgentInStore(
          { db, clock },
          {
            session_token: TOKEN,
            client_id: "again",
            client_name: "x",
            reconnect_agent_id: agentId,
          },
        );
      return {
        revoked: await reconnect(revoked),
        unknown: await reconnect(newId(AgentId)),
        suspended: await reconnect(suspended),
        status: findAgent(db, suspended)?.status,
        choices: reconnectChoicesInStore({ db }),
      };
    });
    expect(result.revoked).toEqual({ kind: "invalid" });
    expect(result.unknown).toEqual({ kind: "invalid" });
    expect(result.suspended.kind).toBe("ok");
    expect(result.status).toBe("suspended");
    expect(result.choices.map((c) => [c.name, c.suspended])).toEqual([
      ["s", true],
    ]);
  });
});
