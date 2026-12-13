import { describe, expect, it } from "vitest";
import {
  agentRow,
  keyCredentialRow,
  oauthCredentialRow,
} from "../../test/helpers/rows";
import { withDb } from "../../test/helpers/db";
import { insertAgent } from "./agents";
import {
  findCredentialByKeyHash,
  findCredentialByOauthClientId,
  insertCredential,
} from "./agent-credentials";

describe("agent_credentials", () => {
  it("finds a key credential by its hash", async () => {
    const agent = agentRow();
    const credential = keyCredentialRow(agent.id, "hash-1");
    const found = await withDb((db) => {
      insertAgent(db, agent);
      insertCredential(db, credential);
      return findCredentialByKeyHash(db, "hash-1");
    });
    expect(found).toEqual(credential);
  });

  it("finds an OAuth credential by its client ID", async () => {
    const agent = agentRow();
    const credential = oauthCredentialRow(agent.id, "client-1");
    const found = await withDb((db) => {
      insertAgent(db, agent);
      insertCredential(db, credential);
      return findCredentialByOauthClientId(db, "client-1");
    });
    expect(found).toEqual(credential);
  });

  it("does not find a key by an OAuth client ID, or the other way round", async () => {
    const agent = agentRow();
    const [byKey, byClient] = await withDb((db) => {
      insertAgent(db, agent);
      insertCredential(db, keyCredentialRow(agent.id, "same-text"));
      insertCredential(db, oauthCredentialRow(agent.id, "other-text"));
      return [
        findCredentialByOauthClientId(db, "same-text"),
        findCredentialByKeyHash(db, "other-text"),
      ] as const;
    });
    expect(byKey).toBeNull();
    expect(byClient).toBeNull();
  });

  it("does not allow two credentials with the same key hash", async () => {
    const agent = agentRow();
    await withDb((db) => {
      insertAgent(db, agent);
      insertCredential(db, keyCredentialRow(agent.id, "hash-1"));
      expect(() =>
        insertCredential(db, keyCredentialRow(agent.id, "hash-1")),
      ).toThrow(/UNIQUE/);
    });
  });
});
