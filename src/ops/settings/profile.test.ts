// The user's own name and icon.
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { approvalHarness } from "../../../test/helpers/approvals";
import { withDb } from "../../../test/helpers/db";
import { userRow } from "../../../test/helpers/rows";
import type { Db } from "../../store/db";
import { getFile, profileAvatarFileKey } from "../../store/files";
import { getUser, insertUser } from "../../store/users";
import { getHomeSummary } from "./home-summary";
import { findAvatarForSessionInStore } from "../agents/manage-agents";
import { renameProfile, setProfileAvatar } from "./profile";

const OPS = [renameProfile, setProfileAvatar, getHomeSummary];

// The smallest PNG: the 8-byte signature and an empty IHDR-like tail.
const PNG_BASE64 = btoa(
  String.fromCharCode(
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    0,
    0,
    0,
    0,
  ),
);

async function setup(db: Db) {
  insertUser(db, userRow({ github_login: "Test-Owner" }));
  return approvalHarness(db, OPS, undefined, undefined, { files: env.FILES });
}

it("only includes onboarding metadata for clients requesting it", async () => {
  const { current, legacy } = await withDb(async (db) => {
    const t = await setup(db);
    return {
      current: await t.userCall("get_home_summary", { include_setup: true }),
      legacy: await t.userCall("get_home_summary", {}),
    };
  });
  expect(current).toMatchObject({
    result: {
      data: {
        setup: { firstAgent: false, accountCreatedAt: userRow().created_at },
      },
    },
  });
  expect(legacy).not.toHaveProperty("result.data.setup");
});
describe("rename_profile", () => {
  it("shows the GitHub login until a name is set, and goes back to it when the name is emptied", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      const before = await t.userCall("get_home_summary", {});
      await t.userCall("rename_profile", { name: "  Takuma  " });
      const named = await t.userCall("get_home_summary", {});
      await t.userCall("rename_profile", { name: "" });
      return { before, named, after: getUser(db)?.display_name };
    });
    expect(outcome.before).toMatchObject({
      result: {
        data: { profile: { name: "Test-Owner", github_login: "Test-Owner" } },
      },
    });
    expect(outcome.named).toMatchObject({
      result: { data: { profile: { name: "Takuma" } } },
    });
    expect(outcome.after).toBeNull();
  });

  it("refuses a name longer than 50 characters", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      return t.userCall("rename_profile", { name: "x".repeat(51) });
    });
    expect(outcome).toMatchObject({ result: { status: "invalid_input" } });
  });
});

describe("set_profile_avatar", () => {
  it("keeps an emoji with its color, and the summary gives it to the screen", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      await t.userCall("set_profile_avatar", {
        avatar: { kind: "emoji", emoji: "🦊", color: "sky" },
      });
      return t.userCall("get_home_summary", {});
    });
    expect(outcome).toMatchObject({
      result: {
        data: {
          profile: { avatar: { kind: "emoji", emoji: "🦊", color: "sky" } },
        },
      },
    });
  });

  it("stores an uploaded image, serves it from the profile path, and removes it on reset", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      const set = await t.userCall("set_profile_avatar", {
        avatar: { kind: "image", mime: "image/png", data_base64: PNG_BASE64 },
      });
      const user = getUser(db);
      if (user === null) throw new Error("no user");
      const key = profileAvatarFileKey(user.id);
      const stored = await getFile(env.FILES, key);
      const lookup = await findAvatarForSessionInStore(
        { db, clock: t.clock },
        { session_token: t.login.session_token, agent_id: "profile" },
      );
      await t.userCall("set_profile_avatar", { avatar: null });
      return {
        set,
        stored: stored?.length ?? 0,
        lookup,
        afterReset: await getFile(env.FILES, key),
      };
    });
    expect(outcome.set).toMatchObject({
      result: { status: "ok", data: { avatar: { kind: "image" } } },
    });
    expect(outcome.stored).toBeGreaterThan(0);
    expect(outcome.lookup).toMatchObject({ kind: "ok", mime: "image/png" });
    expect(outcome.afterReset).toBeNull();
  });

  it("refuses an image whose bytes are not the type it claims", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db);
      return t.userCall("set_profile_avatar", {
        avatar: {
          kind: "image",
          mime: "image/png",
          data_base64: btoa("not a png"),
        },
      });
    });
    expect(outcome).toMatchObject({ result: { status: "invalid_input" } });
  });
});
