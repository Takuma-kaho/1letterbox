// The website's contact form endpoint.
import { describe, expect, it } from "vitest";
import { handleContact, type ContactEnv } from "./contact";

type Sent = EmailMessageBuilder;

function fakeEnv(opts: { allow?: boolean; fail?: boolean } = {}) {
  const sent: Sent[] = [];
  const env: ContactEnv = {
    CONTACT_TO: "owner@example.com",
    CONTACT_MAIL: {
      send(message: Sent) {
        if (opts.fail === true) return Promise.reject(new Error("refused"));
        sent.push(message);
        return Promise.resolve({ messageId: "<id@example.com>" });
      },
    },
    CONTACT_LIMIT: {
      limit: () => Promise.resolve({ success: opts.allow ?? true }),
    },
  };
  return { env, sent };
}

function post(fields: Record<string, string | File>): Request {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return new Request("https://1letterbox.com/api/contact", {
    method: "POST",
    body: form,
  });
}

const VALID = {
  kind: "bug",
  name: "Hanako",
  email: "hanako@example.com",
  body: "The allow button does nothing.",
  agree: "on",
  website: "",
};

describe("POST /api/contact", () => {
  it("mails the support inbox with the sender as the reply address, and answers with a receipt number", async () => {
    const { env, sent } = fakeEnv();
    const response = await handleContact(post(VALID), env);
    const result: unknown = await response.json();
    expect(result).toMatchObject({ ok: true });
    expect(JSON.stringify(result)).toMatch(/"id":"\d{6}"/);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: "owner@example.com",
      replyTo: "hanako@example.com",
    });
    expect(sent[0]?.subject).toContain("不具合：Hanako");
    expect(sent[0]?.text).toContain("The allow button does nothing.");
  });

  it("attaches an image, and refuses a file that is not an image", async () => {
    const png = new File(
      [new Uint8Array([0x89, 0x50, 0x4e, 0x47])],
      "shot.png",
      {
        type: "image/png",
      },
    );
    const ok = fakeEnv();
    await handleContact(post({ ...VALID, image: png }), ok.env);
    expect(ok.sent[0]?.attachments).toMatchObject([
      { filename: "shot.png", type: "image/png", disposition: "attachment" },
    ]);

    const exe = new File(["MZ"], "run.exe", {
      type: "application/x-msdownload",
    });
    const refused = fakeEnv();
    const response = await handleContact(
      post({ ...VALID, image: exe }),
      refused.env,
    );
    expect(response.status).toBe(400);
    expect(refused.sent).toHaveLength(0);
  });

  it("refuses missing fields, no consent, a line break in the name, and a filled hidden field", async () => {
    for (const bad of [
      { ...VALID, email: "not-an-address" },
      { ...VALID, body: "   " },
      { ...VALID, agree: "" },
      { ...VALID, name: "Hanako\r\nBcc: x@example.com" },
      { ...VALID, website: "https://spam.example" },
    ]) {
      const { env, sent } = fakeEnv();
      const response = await handleContact(post(bad), env);
      expect(response.status).toBe(400);
      expect(sent).toHaveLength(0);
    }
  });

  it("refuses when the same address sends too often, and says so when mail cannot be sent", async () => {
    const limited = await handleContact(
      post(VALID),
      fakeEnv({ allow: false }).env,
    );
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({ ok: false, error: "limit" });

    const failed = await handleContact(
      post(VALID),
      fakeEnv({ fail: true }).env,
    );
    expect(failed.status).toBe(502);
    expect(await failed.json()).toEqual({ ok: false, error: "failed" });
  });
});

it("requires a dedicated hosted sender and never falls back to the public sender", async () => {
  const { env, sent } = fakeEnv();
  const hosted = { ...env, HOSTED_APP_ORIGIN: "https://app.example" };
  expect((await handleContact(post(VALID), hosted)).status).toBe(503);
  expect(sent).toHaveLength(0);
  await handleContact(post(VALID), {
    ...hosted,
    CONTACT_FROM: "contact@test.example",
  });
  expect(sent[0]?.from).toMatchObject({ email: "contact@test.example" });
});
