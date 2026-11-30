import { describe, expect, it } from "vitest";
import { FakeClock } from "../../test/helpers/clock";
import { withDb } from "../../test/helpers/db";
import { sha256Hex } from "../shared/crypto";
import { SessionId, newId } from "../shared/ids";
import { findAgent } from "../store/agents";
import { findCredentialByOauthClientId } from "../store/agent-credentials";
import type { Db } from "../store/db";
import { insertSession } from "../store/sessions";
import { agentName, connectAgentInStore } from "./connect-agent";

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
});
