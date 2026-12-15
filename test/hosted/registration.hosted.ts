import { it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:workers";
import { setup } from "./fixtures";
import {
  stage,
  readStep,
  reserveIdentity,
  identityKey,
} from "../../src/store/registration";
beforeEach(async () => {
  await setup();
});
it("makes login steps single-use and keeps provider namespaces separate", async () => {
  const token = await stage(env, { subject: "example" });
  expect(await readStep(env, token, true)).toEqual({ subject: "example" });
  expect(await readStep(env, token, true)).toBeNull();
  const key = await identityKey(env, {
    provider: "google",
    subject: "42",
    email: null,
  });
  expect(key).not.toBe(
    await identityKey(env, { provider: "github", subject: "42", email: null }),
  );
  const a = await Promise.all([
    reserveIdentity(env, key, "free"),
    reserveIdentity(env, key, "free"),
  ]);
  expect(a[0]).toEqual(a[1]);
});
