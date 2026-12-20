import { describe, expect, it } from "vitest";
import { z } from "zod";
import { FakeClock } from "../../../test/helpers/clock";
import { withDb } from "../../../test/helpers/db";
import { oauthCredentialRow } from "../../../test/helpers/rows";
import { sha256Hex } from "../../shared/crypto";
import { AgentId, CredentialId, SessionId, newId } from "../../shared/ids";
import { findAgent } from "../../store/agents";
import {
  deleteOlderOauthCredentials,
  findOauthCredential,
  insertCredential,
} from "../../store/agent-credentials";
import type { Db } from "../../store/db";
import { insertSession } from "../../store/sessions";
import {
  agentName,
  connectAgentInStore,
  CONSENT_REDIRECT_MS,
  connectionsWithoutAppInStore,
  earlierDecisionInStore,
  exchangeConnectionInStore,
  isNewNameTakenInStore,
  reconnectChoicesInStore,
  recordConnectionAppsInStore,
  rememberConsentRedirectInStore,
  type ConnectInput,
} from "./connect-agent";

const TOKEN = "session-token-0123456789";
const MUSE = { app_name: "Muse", app_key: "host:muse.example" };
const OTHER = { app_name: "Other", app_key: "host:other.example" };

async function seedSession(db: Db, expiresAt: number) {
  insertSession(db, {
    id: newId(SessionId),
    token_hash: await sha256Hex(TOKEN),
    device_name: "Test",
    last_used_at: 0,
    expires_at: expiresAt,
  });
}

let pages = 0;

/** A decision from a consent page of its own, unless one is given. */
function asNew(
  app = MUSE,
  name = "",
  consentHash = `page-${pages++}`,
): ConnectInput {
  return {
    session_token: TOKEN,
    consent_hash: consentHash,
    app,
    agent: { kind: "new", name },
  };
}

function asExisting(
  agentId: AgentId,
  app = MUSE,
  consentHash = `page-${pages++}`,
): ConnectInput {
  return {
    session_token: TOKEN,
    consent_hash: consentHash,
    app,
    agent: { kind: "existing", agent_id: agentId },
  };
}

async function connected(
  db: Db,
  clock: FakeClock,
  input: ConnectInput,
): Promise<{ agent_id: AgentId; credential_id: CredentialId }> {
  const outcome = await connectAgentInStore(
    { db, clock, edition: "self-hosted" },
    input,
  );
  if (outcome.kind !== "ok") throw new Error("Expected ok.");
  return outcome;
}

describe("connectAgentInStore", () => {
  it("enforces the last slot without blocking reconnects or a repeated consent", async () => {
    const clock = new FakeClock();
    await withDb(async (db) => {
      await seedSession(db, clock.now() + 1000);
      const deps = { db, clock, maximum: 1, edition: "hosted" } as const;
      const input = asNew();
      const first = await connectAgentInStore(deps, input);
      if (first.kind !== "ok") throw Error("Expected available slot");
      expect(await connectAgentInStore(deps, input)).toEqual(first);
      expect(await connectAgentInStore(deps, asNew(OTHER))).toEqual({
        kind: "limit",
      });
      expect(
        (await connectAgentInStore(deps, asExisting(first.agent_id))).kind,
      ).toBe("ok");
      expect(
        (await connectAgentInStore({ ...deps, maximum: null }, asNew(OTHER)))
          .kind,
      ).toBe("ok");
    });
  });
  it("refuses without a current login", async () => {
    const clock = new FakeClock();
    const outcome = await withDb(async (db) => {
      await seedSession(db, clock.now());
      return connectAgentInStore(
        { db, clock, edition: "self-hosted" },
        asNew(),
      );
    });
    expect(outcome).toEqual({ kind: "unauthorized" });
  });

  it("makes a new agent with the typed name, or the app's name, and records the app on its own connection", async () => {
    const clock = new FakeClock();
    const result = await withDb(async (db) => {
      await seedSession(db, clock.now() + 1_000);
      const typed = await connected(db, clock, asNew(MUSE, "  Work  "));
      const blank = await connected(db, clock, asNew(MUSE, "   "));
      return {
        typed: findAgent(db, typed.agent_id)?.name,
        blank: findAgent(db, blank.agent_id)?.name,
        credential: findOauthCredential(db, typed.credential_id),
      };
    });
    expect(result.typed).toBe("Work");
    expect(result.blank).toBe("Muse");
    expect(result.credential).toMatchObject({
      method: "oauth",
      oauth_client_id: null,
      app_name: "Muse",
      app_key: "host:muse.example",
    });
  });

  it("keeps the agents of two accounts of one app apart, and reconnects one without cutting off the other", async () => {
    const clock = new FakeClock();
    const result = await withDb(async (db) => {
      await seedSession(db, clock.now() + 1_000);
      const work = await connected(db, clock, asNew(MUSE, "Work"));
      const home = await connected(db, clock, asNew(MUSE, "Home"));
      // The agent also has a key; reconnecting over OAuth leaves it.
      insertCredential(db, {
        id: newId(CredentialId),
        agent_id: work.agent_id,
        method: "key",
        key_hash: "hash",
        oauth_client_id: null,
        app_name: null,
        app_key: null,
        consent_hash: null,
        created_at: clock.now(),
      });
      clock.advance(1);
      const again = await connected(db, clock, asExisting(work.agent_id));
      // Until the new connection is first used, the old one still works.
      const beforeFinish = findOauthCredential(db, work.credential_id);
      cutOlder(db, again);
      return {
        work,
        home,
        again,
        beforeFinish,
        oldWork: findOauthCredential(db, work.credential_id),
        newWork: findOauthCredential(db, again.credential_id),
        stillHome: findOauthCredential(db, home.credential_id),
        agents: db.all(z.object({ id: z.string() }), "SELECT id FROM agents"),
        keys: db.all(
          z.object({ n: z.number() }),
          "SELECT COUNT(*) AS n FROM agent_credentials WHERE method = 'key'",
        )[0]?.n,
        logged: db.all(
          z.object({ result: z.string() }),
          "SELECT result FROM audit_logs ORDER BY at, id",
        ),
      };
    });
    expect(result.home.agent_id).not.toBe(result.work.agent_id);
    expect(result.again.agent_id).toBe(result.work.agent_id);
    expect(result.beforeFinish?.agent_id).toBe(result.work.agent_id);
    expect(result.oldWork).toBeNull();
    expect(result.newWork?.agent_id).toBe(result.work.agent_id);
    expect(result.stillHome?.agent_id).toBe(result.home.agent_id);
    expect(result.agents).toHaveLength(2);
    expect(result.keys).toBe(1);
    expect(result.logged.map((r) => r.result).sort()).toEqual([
      "agent_connected",
      "agent_connected",
      "agent_reconnected",
    ]);
  });

  it("makes one connection for one consent page, even when its decision comes twice", async () => {
    const clock = new FakeClock();
    const result = await withDb(async (db) => {
      await seedSession(db, clock.now() + 1_000);
      const first = await connected(db, clock, asNew(MUSE, "Work", "same"));
      const second = await connected(db, clock, asNew(MUSE, "Work", "same"));
      const existing = await connected(
        db,
        clock,
        asExisting(first.agent_id, MUSE, "again"),
      );
      const existingTwice = await connected(
        db,
        clock,
        asExisting(first.agent_id, MUSE, "again"),
      );
      return {
        first,
        second,
        existing,
        existingTwice,
        agents: db.all(z.object({ id: z.string() }), "SELECT id FROM agents"),
      };
    });
    expect(result.second).toEqual({ kind: "ok", ...result.first });
    expect(result.existingTwice).toEqual({ kind: "ok", ...result.existing });
    expect(result.agents).toHaveLength(1);
  });

  it("refuses to reconnect a revoked or unknown agent, and keeps a suspended one suspended", async () => {
    const clock = new FakeClock();
    const result = await withDb(async (db) => {
      await seedSession(db, clock.now() + 1_000);
      const revoked = (await connected(db, clock, asNew(MUSE, "r"))).agent_id;
      const suspended = (await connected(db, clock, asNew(MUSE, "s"))).agent_id;
      db.run("UPDATE agents SET status = 'revoked' WHERE id = ?", revoked);
      db.run(
        "UPDATE agents SET status = 'suspended', suspended_reason = 'anomaly' WHERE id = ?",
        suspended,
      );
      const reconnect = (agentId: AgentId) =>
        connectAgentInStore(
          { db, clock, edition: "self-hosted" },
          asExisting(agentId),
        );
      return {
        revoked: await reconnect(revoked),
        unknown: await reconnect(newId(AgentId)),
        suspended: await reconnect(suspended),
        status: findAgent(db, suspended)?.status,
      };
    });
    expect(result.revoked).toEqual({ kind: "invalid" });
    expect(result.unknown).toEqual({ kind: "invalid" });
    expect(result.suspended.kind).toBe("ok");
    expect(result.status).toBe("suspended");
  });
});

/** What the first use of a connection does (see verifyAgentCredential). */
function cutOlder(
  db: Db,
  made: { agent_id: AgentId; credential_id: CredentialId },
): void {
  deleteOlderOauthCredentials(db, made.agent_id, made.credential_id);
}

describe("cutting off older connections", () => {
  it("cuts off only the connections allowed before, so the newest reconnect stays", async () => {
    const clock = new FakeClock();
    const result = await withDb(async (db) => {
      await seedSession(db, clock.now() + 1_000);
      const old = await connected(db, clock, asNew(MUSE, "Work"));
      const first = await connected(db, clock, asExisting(old.agent_id));
      const second = await connected(db, clock, asExisting(old.agent_id));
      cutOlder(db, first);
      const afterFirst = {
        old: findOauthCredential(db, old.credential_id),
        second: findOauthCredential(db, second.credential_id),
      };
      cutOlder(db, second);
      const exchanged = {
        first: exchangeConnectionInStore({ db }, first.credential_id),
        second: exchangeConnectionInStore({ db }, second.credential_id),
      };
      return {
        afterFirst,
        exchanged,
        first: findOauthCredential(db, first.credential_id),
        second: findOauthCredential(db, second.credential_id),
      };
    });
    expect(result.afterFirst.old).toBeNull();
    expect(result.afterFirst.second).not.toBeNull();
    expect(result.first).toBeNull();
    expect(result.second).not.toBeNull();
    // A code for the cut-off connection gets no tokens.
    expect(result.exchanged).toEqual({ first: false, second: true });
  });
});

describe("earlierDecisionInStore", () => {
  it("tells a second decision what the first one did, for a minute", async () => {
    const clock = new FakeClock();
    const result = await withDb(async (db) => {
      await seedSession(db, clock.now() + 1_000_000);
      const none = earlierDecisionInStore({ db, clock }, "page");
      const made = await connected(db, clock, asNew(MUSE, "Work", "page"));
      const pending = earlierDecisionInStore({ db, clock }, "page");
      rememberConsentRedirectInStore(
        { db },
        made.credential_id,
        "https://muse.example/cb?code=c",
      );
      const done = earlierDecisionInStore({ db, clock }, "page");
      clock.advance(CONSENT_REDIRECT_MS + 1);
      const late = earlierDecisionInStore({ db, clock }, "page");
      return { none, pending, done, late };
    });
    expect(result).toEqual({
      none: { kind: "none" },
      pending: { kind: "pending" },
      done: { kind: "done", redirect: "https://muse.example/cb?code=c" },
      late: { kind: "none" },
    });
  });

  it("forgets the redirect once the app has its tokens", async () => {
    const clock = new FakeClock();
    const after = await withDb(async (db) => {
      await seedSession(db, clock.now() + 1_000);
      const made = await connected(db, clock, asNew(MUSE, "Work", "page"));
      rememberConsentRedirectInStore(
        { db },
        made.credential_id,
        "https://x/cb",
      );
      exchangeConnectionInStore({ db }, made.credential_id);
      return earlierDecisionInStore({ db, clock }, "page");
    });
    expect(after).toEqual({ kind: "pending" });
  });
});

describe("isNewNameTakenInStore", () => {
  it("is true for the name of an agent not revoked, but not again for a page already decided", async () => {
    const clock = new FakeClock();
    const result = await withDb(async (db) => {
      await seedSession(db, clock.now() + 1_000);
      await connected(db, clock, asNew(MUSE, "Work", "decided"));
      const gone = await connected(db, clock, asNew(MUSE, "Gone"));
      db.run(
        "UPDATE agents SET status = 'revoked' WHERE id = ?",
        gone.agent_id,
      );
      const taken = (name: string, consentHash = "fresh") =>
        isNewNameTakenInStore({ db }, { name, consent_hash: consentHash });
      return {
        same: taken("  Work "),
        other: taken("Home"),
        revoked: taken("Gone"),
        decided: taken("Work", "decided"),
      };
    });
    expect(result).toEqual({
      same: true,
      other: false,
      revoked: false,
      decided: false,
    });
  });
});

describe("reconnectChoicesInStore", () => {
  it("offers every agent not revoked, marking those of the same app", async () => {
    const clock = new FakeClock();
    const choices = await withDb(async (db) => {
      await seedSession(db, clock.now() + 1_000);
      await connected(db, clock, asNew(MUSE, "Muse agent"));
      await connected(db, clock, asNew(OTHER, "Other agent"));
      const revoked = await connected(db, clock, asNew(MUSE, "Gone"));
      db.run(
        "UPDATE agents SET status = 'revoked' WHERE id = ?",
        revoked.agent_id,
      );
      return reconnectChoicesInStore({ db }, MUSE.app_key);
    });
    expect(
      choices
        .map((c) => [c.name, c.same_app])
        .sort(([a], [b]) => String(a).localeCompare(String(b))),
    ).toEqual([
      ["Muse agent", true],
      ["Other agent", false],
    ]);
  });
});

describe("older OAuth connections", () => {
  it("are listed until their app is recorded", async () => {
    const clock = new FakeClock();
    const result = await withDb(async (db) => {
      await seedSession(db, clock.now() + 1_000);
      const agent = await connected(db, clock, asNew(OTHER, "Old"));
      // A connection made before apps were recorded: only its client ID.
      const older = oauthCredentialRow(agent.agent_id, "client-1");
      db.run(
        "DELETE FROM agent_credentials WHERE agent_id = ?",
        agent.agent_id,
      );
      insertCredential(db, older);
      const before = connectionsWithoutAppInStore({ db });
      recordConnectionAppsInStore({ db }, [{ id: older.id, app: MUSE }]);
      return {
        before,
        after: connectionsWithoutAppInStore({ db }),
        choices: reconnectChoicesInStore({ db }, MUSE.app_key),
      };
    });
    expect(result.before).toHaveLength(1);
    expect(result.before[0]?.oauth_client_id).toBe("client-1");
    expect(result.after).toEqual([]);
    expect(result.choices.map((c) => c.same_app)).toEqual([true]);
  });
});

describe("agentName", () => {
  it("keeps up to 50 characters, and names a blank one", () => {
    expect(agentName("  Muse  ")).toBe("Muse");
    expect(agentName("あ".repeat(60))).toBe("あ".repeat(50));
    expect(agentName("   ")).toBe("Agent");
  });
});
