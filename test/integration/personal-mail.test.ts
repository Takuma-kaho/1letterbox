// End-to-end for stage 7 through the Worker: connect a personal Gmail address,
// let an agent send from it, approve the send (marked W09), and the Worker's
// own Gmail sender sends it, with Google replaced by a fake.
// The sign-in itself is in google-sending.test.ts.
import { env, exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { SEND_SECRET_CONTEXT } from "../../src/ops/connections/connect-sending";
import { encryptSecret, importSecretKey } from "../../src/shared/crypto";
import { OutgoingMailId } from "../../src/shared/ids";
import { SCREEN_API, screenResultSchema } from "../../src/shared/screen-api";
import { connectSending } from "../../src/store/mail-connections";
import { findOutgoingMail } from "../../src/store/outgoing-mails";
import { getUser, insertUser } from "../../src/store/users";
import {
  ORIGIN,
  addAgent,
  addSession,
  callTool,
  toolContentOf,
  withAppDb,
} from "../helpers/app";
import { userRow } from "../helpers/rows";

const PERSONAL = "someone@personal.example";

afterEach(() => {
  vi.restoreAllMocks();
});

async function screenOp<Name extends keyof typeof SCREEN_API>(
  cookie: string,
  operation: Name,
  input: unknown,
) {
  const response = await exports.default.fetch(
    `${ORIGIN}/api/ops/${operation}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `__Host-session=${cookie}`,
        Origin: ORIGIN,
      },
      body: JSON.stringify(input),
    },
  );
  const json: unknown = await response.json();
  return screenResultSchema(operation).parse(json);
}

/** Google answers the token refresh and takes the mail. Returns the mails sent. */
function fakeGmail(): string[] {
  const raws: string[] = [];
  const realFetch = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    if (request.url === "https://oauth2.googleapis.com/token")
      return Response.json({ access_token: "access-1" });
    if (
      request.url ===
      "https://gmail.googleapis.com/gmail/v1/users/me/messages/send"
    ) {
      const { raw } = z.object({ raw: z.string() }).parse(await request.json());
      const bytes = Uint8Array.from(
        atob(raw.replaceAll("-", "+").replaceAll("_", "/")),
        (c) => c.charCodeAt(0),
      );
      raws.push(new TextDecoder().decode(bytes));
      return Response.json({ id: "gmail-1" });
    }
    return realFetch(input, init);
  });
  return raws;
}

const Structured = z.object({
  status: z.string(),
  outgoing_id: OutgoingMailId.optional(),
});

describe("Stage 7 end-to-end (sending from a personal Gmail address)", () => {
  it(
    "sends from the personal address with Gmail after the user allows and approves it",
    { timeout: 20_000 },
    async () => {
      const cookie = await addSession();
      const { agent, key } = await addAgent();
      await withAppDb((db) => {
        if (getUser(db) === null) insertUser(db, userRow());
      });

      // Connect the personal mail, and its sending (as after the Google sign-in).
      const connected = SCREEN_API.connect_mail.output.parse(
        (await screenOp(cookie, "connect_mail", { address: PERSONAL })).data,
      );
      const sealed = await encryptSecret(
        await importSecretKey(env.ENCRYPTION_KEY),
        "refresh-1",
        SEND_SECRET_CONTEXT,
      );
      await withAppDb((db) =>
        connectSending(db, connected.connection_id, {
          account: PERSONAL,
          secret: new Uint8Array(sealed).buffer,
        }),
      );

      expect(
        (
          await screenOp(cookie, "allow_personal_sender", {
            agent_id: agent.id,
            address_id: connected.address_id,
          })
        ).status,
      ).toBe("ok");

      const raws = fakeGmail();
      // The agent's call waits for the approval; the user approves meanwhile.
      const sending = callTool(key, "send_mail", {
        from_address_id: connected.address_id,
        to: ["friend@example.com"],
        subject: "Hello",
        body: "Sent from the personal address.",
        request_key: "personal-send-0001",
      });
      let approval;
      for (let tries = 0; approval === undefined && tries < 50; tries += 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        approval = SCREEN_API.list_approvals.output
          .parse((await screenOp(cookie, "list_approvals", {})).data)
          .approvals.find((a) => a.from_personal === true);
      }
      expect(approval).toMatchObject({ kind: "send", address: PERSONAL });
      expect(raws).toEqual([]);
      expect(
        (
          await screenOp(cookie, "approve", {
            approval_id: approval?.approval_id,
          })
        ).status,
      ).toBe("ok");

      const done = Structured.parse(toolContentOf(await sending).structured);
      expect(done.status).toBe("ok");
      const outgoingId = OutgoingMailId.parse(done.outgoing_id);
      expect(raws).toHaveLength(1);
      expect(raws[0]).toContain(`From: ${PERSONAL}\r\n`);
      expect(raws[0]).toContain(
        `Message-ID: <${outgoingId}@${env.ADDRESS_DOMAIN}>\r\n`,
      );
      const outgoing = await withAppDb((db) =>
        findOutgoingMail(db, outgoingId),
      );
      expect(outgoing?.status).toBe("sent");
    },
  );
});
