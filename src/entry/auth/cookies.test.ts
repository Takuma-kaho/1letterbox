import { describe, expect, it } from "vitest";
import { clearCookie, cookieValue, safeReturnPath, setCookie } from "./cookies";

describe("safeReturnPath", () => {
  it("keeps a plain path in this app", () => {
    expect(safeReturnPath("/oauth/authorize?client_id=x&state=y")).toBe(
      "/oauth/authorize?client_id=x&state=y",
    );
  });

  it("falls back to / for anything that could leave the app", () => {
    for (const value of [
      null,
      "",
      "https://evil.example",
      "//evil.example",
      "/\\evil.example",
      "evil",
    ]) {
      expect(safeReturnPath(value)).toBe("/");
    }
  });
});

describe("cookies", () => {
  it("are set for this site only, over HTTPS, hidden from scripts", () => {
    expect(setCookie("__Host-session", "abc", 60)).toBe(
      "__Host-session=abc; Max-Age=60; Path=/; Secure; HttpOnly; SameSite=Lax",
    );
    expect(clearCookie("__Host-session")).toContain("Max-Age=0");
  });

  it("are read by name from the Cookie header", () => {
    const request = new Request("https://app.example", {
      headers: { Cookie: "a=1; __Host-session=x=y; b=2" },
    });
    expect(cookieValue(request, "__Host-session")).toBe("x=y");
    expect(cookieValue(request, "missing")).toBeNull();
  });
});
