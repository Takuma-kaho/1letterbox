import { it, expect } from "vitest";
import { hostedRedirect } from "./worker";
it("uses hosted sign-in from each language without touching the self-hosted default", () => {
  const url = new URL(
    "https://example.org/en/signup/plan/?return=https://other.example",
  );
  const app = "https://app.example.org";
  expect(hostedRedirect(url)).toBeNull();
  expect(hostedRedirect(url, app)?.headers.get("location")).toBe(
    app + "/signup",
  );
  expect(
    hostedRedirect(new URL("/go/login", url), app)?.headers.get("location"),
  ).toBe(app + "/login");
  expect(hostedRedirect(new URL("/api/checkout", url), app)?.status).toBe(404);
  expect(hostedRedirect(url, url.origin)?.headers.get("location")).toBe(
    url.origin + "/signup",
  );
  for (const path of ["/login", "/signup", "/api/checkout/session"])
    expect(hostedRedirect(new URL(path, url), url.origin)?.status).toBe(404);
  expect(hostedRedirect(url, "http://example.org")?.status).toBe(503);
  expect(hostedRedirect(new URL("/privacy/", url), app)).toBeNull();
});
