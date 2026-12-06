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

describe("subscribeThisBrowser on a browser with push", () => {
  function stubPush(options: {
    permission: NotificationPermission;
    subscribe: () => Promise<unknown>;
  }) {
    const requestPermission = vi.fn();
    const subscribe = vi.fn(options.subscribe);
    vi.stubGlobal("PushManager", class {});
    vi.stubGlobal("Notification", {
      permission: options.permission,
      requestPermission,
    });
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (Macintosh) Safari",
      serviceWorker: {
        ready: Promise.resolve({
          pushManager: {
            subscribe,
            getSubscription: () => Promise.resolve(null),
          },
        }),
      },
    });
    return { requestPermission, subscribe };
  }

  it("subscribes straight away and lets subscribing ask for permission", async () => {
    const { requestPermission, subscribe } = stubPush({
      permission: "default",
      subscribe: () =>
        Promise.resolve({
          toJSON: () => ({
            endpoint: "https://web.push.apple.com/abc",
            keys: { p256dh: "p", auth: "a" },
          }),
        }),
    });
    const outcome = await subscribeThisBrowser("AQID");
    expect(outcome.kind).toBe("subscribed");
    expect(subscribe).toHaveBeenCalledOnce();
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it("says denied when the person does not allow notices", async () => {
    stubPush({
      permission: "default",
      subscribe: () => Promise.reject(new Error("NotAllowedError")),
    });
    expect(await subscribeThisBrowser("AQID")).toEqual({ kind: "denied" });
  });

  it("says denied without asking when notices are blocked", async () => {
    const { subscribe } = stubPush({
      permission: "denied",
      subscribe: () => Promise.reject(new Error("unreachable")),
    });
    expect(await subscribeThisBrowser("AQID")).toEqual({ kind: "denied" });
    expect(subscribe).not.toHaveBeenCalled();
  });

  it("says failed when subscribing fails after permission is granted", async () => {
    stubPush({
      permission: "granted",
      subscribe: () => Promise.reject(new Error("AbortError")),
    });
    expect(await subscribeThisBrowser("AQID")).toEqual({ kind: "failed" });
  });
});
