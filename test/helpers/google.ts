// A fake Google for the sending sign-in tests. It answers the token and
// userinfo requests the way Google does, and passes every other request on.
import { vi } from "vitest";
import { GMAIL_SEND_SCOPE } from "../../src/external/google";

export type FakeGoogle = {
  account: string;
  /** Leave out gmail.send from the granted scope, as when the user unticks it. */
  noSendScope?: boolean;
  refused?: boolean;
  down?: boolean;
};

/** Replace fetch so Google answers with the given account. Returns the token request bodies. */
export function fakeGoogle(google: FakeGoogle): string[] {
  const seen: string[] = [];
  const realFetch = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    const { hostname, pathname } = new URL(request.url);
    if (hostname === "oauth2.googleapis.com" && pathname === "/token") {
      seen.push(await request.text());
      if (google.down === true) return new Response(null, { status: 503 });
      if (google.refused === true)
        return Response.json({ error: "invalid_grant" }, { status: 400 });
      return Response.json({
        access_token: "test-access-token",
        refresh_token: "test-refresh-token",
        scope:
          google.noSendScope === true
            ? "openid email"
            : `openid email ${GMAIL_SEND_SCOPE}`,
      });
    }
    if (
      hostname === "openidconnect.googleapis.com" &&
      pathname === "/v1/userinfo"
    )
      return Response.json({ email: google.account, email_verified: true });
    return realFetch(input, init);
  });
  return seen;
}
