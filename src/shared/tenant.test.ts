// Deployment compatibility and fail-closed selection (SEC26).
import { expect, it } from "vitest";
import { edition } from "./tenant";

it("preserves a self-hosted deployment without new configuration", () => {
  expect(edition({})).toBe("self-hosted");
  expect(edition({ EDITION: "self-hosted" })).toBe("self-hosted");
});
it("SEC26 never selects the fixed store from an ambiguous deployment", () => {
  expect(edition({ EDITION: "hosted" })).toBe("hosted");
  for (const env of [
    { EDITION: "" },
    { EDITION: "Hosted" },
    { HOSTED_ROUTE_KEY: "" },
    { EDITION: "self-hosted", HOSTED_LINK_KEY: "" },
    { HOSTED_SITE: { fetch } },
    { HOSTED_WRAP_KEY: "" },
  ]) {
    expect(() => edition(env)).toThrow();
  }
});
