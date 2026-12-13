import { describe, expect, it } from "vitest";
import { withDb } from "../../test/helpers/db";
import { SessionId, newId } from "../shared/ids";
import {
  deleteSession,
  findSessionByTokenHash,
  insertSession,
  touchSession,
} from "./sessions";

describe("sessions", () => {
  it("finds a session by the hash of its cookie value and records its use", async () => {
    const id = newId(SessionId);
    const found = await withDb((db) => {
      insertSession(db, {
        id,
        token_hash: "hash-1",
        device_name: "Test browser",
        last_used_at: 1,
        expires_at: 10,
      });
      touchSession(db, id, 5, 50);
      return findSessionByTokenHash(db, "hash-1");
    });
    expect(found).toMatchObject({ id, last_used_at: 5, expires_at: 50 });
  });

  it("does not find a deleted session", async () => {
    const id = newId(SessionId);
    const found = await withDb((db) => {
      insertSession(db, {
        id,
        token_hash: "hash-1",
        device_name: "Test browser",
        last_used_at: 1,
        expires_at: 10,
      });
      deleteSession(db, id);
      return findSessionByTokenHash(db, "hash-1");
    });
    expect(found).toBeNull();
  });
});
