import { describe, expect, it } from "vitest";
import { withDb } from "../../test/helpers/db";
import { UserId, newId } from "../shared/ids";
import { getUser, insertUser } from "./users";

describe("users", () => {
  it("returns null before setup, and the user after", async () => {
    const row = {
      id: newId(UserId),
      github_login: "test-user",
      locale: "ja",
      retention_days: 90,
      display_name: null,
      avatar: null,
      created_at: 1,
    };
    const [before, after] = await withDb((db) => {
      const empty = getUser(db);
      insertUser(db, row);
      return [empty, getUser(db)] as const;
    });
    expect(before).toBeNull();
    expect(after).toEqual(row);
  });
});
