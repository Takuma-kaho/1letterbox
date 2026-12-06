import { afterEach, describe, expect, it, vi } from "vitest";
import { keyBytes, subscribeThisBrowser } from "./push";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("keyBytes", () => {
  it("reads base64url without padding", () => {
    expect([...keyBytes("_-8")]).toEqual([255, 239]);
    expect([...keyBytes("AQID")]).toEqual([1, 2, 3]);
  });
});

describe("subscribeThisBrowser", () => {
  it("asks iPhone users for the Home Screen when there is no push", async () => {
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)",
    });
    expect(await subscribeThisBrowser("AQID")).toEqual({
      kind: "needs_home_screen",
    });
  });

  it("says a desktop browser without push is unsupported", async () => {
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (X11; Linux)" });
    expect(await subscribeThisBrowser("AQID")).toEqual({
      kind: "unsupported",
    });
  });
});
