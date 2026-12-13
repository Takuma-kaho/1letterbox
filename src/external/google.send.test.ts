import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { gmailSender } from "./google";

const APP = { client_id: "client", client_secret: "secret" };

afterEach(() => {
  vi.restoreAllMocks();
});

/** Answer the token request, then each send request in turn. */
function fakeGmail(token: Response, sends: Response[]) {
  const requests: Request[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const request = new Request(input, init);
    requests.push(request);
    if (request.url === "https://oauth2.googleapis.com/token")
      return Promise.resolve(token);
    return Promise.resolve(
      sends.shift() ?? new Response(null, { status: 500 }),
    );
  });
  return requests;
}

const send = (large = false) =>
  gmailSender(APP, { sleep: () => Promise.resolve() }).send({
    refresh_token: "refresh-1",
    raw: "Subject: Hi\r\n\r\nü",
    large,
  });

describe("gmailSender", () => {
  it("trades the refresh token for an access token and sends the mail as base64url", async () => {
    const requests = fakeGmail(Response.json({ access_token: "access-1" }), [
      Response.json({ id: "m1" }),
    ]);
    expect(await send()).toEqual({ kind: "sent" });
    expect(await requests[0]?.text()).toContain("grant_type=refresh_token");
    const sendRequest = requests[1];
    expect(sendRequest?.url).toBe(
      "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
    );
    expect(sendRequest?.headers.get("Authorization")).toBe("Bearer access-1");
    const body = z.object({ raw: z.string() }).parse(await sendRequest?.json());
    expect(body.raw).not.toMatch(/[+/=]/);
    const bytes = Uint8Array.from(
      atob(body.raw.replaceAll("-", "+").replaceAll("_", "/")),
      (c) => c.charCodeAt(0),
    );
    expect(new TextDecoder().decode(bytes)).toBe("Subject: Hi\r\n\r\nü");
  });

  it("sends a mail with attachments through the upload path", async () => {
    const requests = fakeGmail(Response.json({ access_token: "access-1" }), [
      Response.json({ id: "m1" }),
    ]);
    expect(await send(true)).toEqual({ kind: "sent" });
    expect(requests[1]?.url).toContain(
      "/upload/gmail/v1/users/me/messages/send",
    );
    expect(requests[1]?.headers.get("Content-Type")).toBe("message/rfc822");
  });

  it("is disconnected when Google refuses the refresh token or the access token", async () => {
    fakeGmail(Response.json({ error: "invalid_grant" }, { status: 400 }), []);
    expect(await send()).toEqual({ kind: "disconnected" });
    vi.restoreAllMocks();
    fakeGmail(Response.json({ access_token: "access-1" }), [
      new Response(null, { status: 401 }),
    ]);
    expect(await send()).toEqual({ kind: "disconnected" });
  });

  it("tries again on a rate limit or a failure at Google, then gives up", async () => {
    fakeGmail(Response.json({ access_token: "access-1" }), [
      new Response(null, { status: 429 }),
      Response.json({ id: "m1" }),
    ]);
    expect(await send()).toEqual({ kind: "sent" });
    vi.restoreAllMocks();
    fakeGmail(Response.json({ access_token: "access-1" }), [
      new Response(null, { status: 503 }),
      new Response(null, { status: 503 }),
      new Response(null, { status: 503 }),
    ]);
    expect(await send()).toEqual({ kind: "failed" });
  });
});
