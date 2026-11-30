import { describe, expect, it } from "vitest";
import { z } from "zod";
import { withDb } from "../../test/helpers/db";
import { MIGRATIONS } from "./schema";

const Name = z.object({ name: z.string() });

describe("Db.migrate", () => {
  it("creates every table of the design", async () => {
    const tables = await withDb((db) =>
      db.all(
        Name,
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'",
      ),
    );
    expect(tables.map((t) => t.name).sort()).toEqual(
      [
        "users",
        "sessions",
        "notification_targets",
        "agents",
        "agent_credentials",
        "request_keys",
        "waits",
        "addresses",
        "retired_addresses",
        "services",
        "service_domains",
        "ledger_entries",
        "mail_connections",
        "view_rules",
        "confirm_settings",
        "send_rules",
        "personal_senders",
        "sender_kinds",
        "mails",
        "held_mails",
        "attachments",
        "codes",
        "approval_requests",
        "outgoing_mails",
        "outgoing_attachments",
        "audit_logs",
      ].sort(),
    );
  });

  it("does nothing when the tables are already up to date", async () => {
    await withDb((db) => {
      expect(MIGRATIONS.length).toBeGreaterThan(0);
      expect(() => db.migrate()).not.toThrow();
    });
  });
});

describe("Db.transaction", () => {
  it("keeps none of the writes when the function throws", async () => {
    const count = await withDb((db) => {
      expect(() =>
        db.transaction(() => {
          db.run(
            "INSERT INTO retired_addresses (address_hash, retired_at) VALUES (?, ?)",
            "h1",
            1,
          );
          throw new Error("stop");
        }),
      ).toThrow("stop");
      return db.all(
        z.object({ n: z.number() }),
        "SELECT COUNT(*) AS n FROM retired_addresses",
      )[0]?.n;
    });
    expect(count).toBe(0);
  });
});

describe("Db queries", () => {
  it("treat bound values as values, not as SQL", async () => {
    const rows = await withDb((db) => {
      db.run(
        "INSERT INTO retired_addresses (address_hash, retired_at) VALUES (?, ?)",
        "x'); DROP TABLE users; --",
        1,
      );
      return db.all(
        Name,
        "SELECT name FROM sqlite_master WHERE name = ?",
        "users",
      );
    });
    expect(rows).toHaveLength(1);
  });

  it("reject a row that does not match the row schema", async () => {
    await withDb((db) => {
      db.run(
        "INSERT INTO retired_addresses (address_hash, retired_at) VALUES (?, ?)",
        "h1",
        1,
      );
      expect(() =>
        db.all(
          z.object({ address_hash: z.number() }),
          "SELECT * FROM retired_addresses",
        ),
      ).toThrow();
    });
  });

  it("enforce declared links between tables", async () => {
    await withDb((db) => {
      expect(() =>
        db.run(
          "INSERT INTO agent_credentials (id, agent_id, method, key_hash, oauth_client_id, created_at) VALUES (?, ?, ?, ?, ?, ?)",
          "cred_x",
          "agt_missing",
          "key",
          "h",
          null,
          1,
        ),
      ).toThrow(/FOREIGN KEY/);
    });
  });
});
