// A fake GitHub for the login tests. It answers the token and user requests
// the way GitHub does, and passes every other request on.
import { vi } from "vitest";

export type FakeGitHub = { login: string | null; down?: boolean };

/** A request GitHub got. Kept as text, because request objects cannot leave the data store that made them. */
export type SeenRequest = { url: string; body: string };

/** Replace fetch so GitHub answers with the given account. Returns the requests GitHub got. */
export function fakeGitHub(account: FakeGitHub): SeenRequest[] {
  const seen: SeenRequest[] = [];
  const realFetch = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    const { hostname, pathname } = new URL(request.url);
    if (hostname === "github.com" && pathname === "/login/oauth/access_token") {
      seen.push({ url: request.url, body: await request.text() });
      if (account.down === true) return new Response(null, { status: 502 });
      return Response.json(
        account.login === null
          ? { error: "bad_verification_code" }
          : { access_token: "test-access-token" },
      );
    }
    if (hostname === "api.github.com" && pathname === "/user") {
      seen.push({ url: request.url, body: "" });
      return Response.json({ login: account.login });
    }
    return realFetch(input, init);
  });
  return seen;
}
