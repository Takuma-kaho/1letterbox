import { exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SEND_SECRET_CONTEXT } from "../../src/ops/connections/connect-sending";
import { decryptSecret, importSecretKey } from "../../src/shared/crypto";
import { MailConnectionId, newId, randomPart } from "../../src/shared/ids";
import { insertAddress } from "../../src/store/addresses";
import {
  findMailConnection,
  insertMailConnection,
  type MailConnectionRow,
} from "../../src/store/mail-connections";
import { ORIGIN, addSession, withAppDb } from "../helpers/app";
import { TEST_ENCRYPTION_KEY } from "../helpers/executor";
import { fakeGoogle, type FakeGoogle } from "../helpers/google";
import { addressRow } from "../helpers/rows";

afterEach(() => {
  vi.restoreAllMocks();
});

function get(path: string, cookie?: string) {
  return exports.default.fetch(`${ORIGIN}${path}`, {
    headers: cookie === undefined ? {} : { Cookie: cookie },
    redirect: "manual",
  });
}

/** A personal address with a connection in the app's store. */
async function addConnection(
  status: MailConnectionRow["status"] = "connected",
) {
  const personal = addressRow({
    address: `someone${randomPart(6)}@gmail.example`,
    kind: "personal",
  });
  const connection: MailConnectionRow = {
    id: newId(MailConnectionId),
    address_id: personal.id,
    mail_service: "gmail",
    forward_address: `${randomPart(24)}@agent.example.com`,
    confirm_code: null,
    status,
    last_received_at: null,
    send_method: null,
    send_secret: null,
    send_account: null,
    send_status: "not_connected",
    created_at: 1,
  };
  await withAppDb((db) => {
    insertAddress(db, personal);
    insertMailConnection(db, connection);
  });
  return { personal, connection };
}

/** Start the sign-in and come back from Google with a code. */
async function signIn(google: (address: string) => FakeGoogle) {
  const session = `__Host-session=${await addSession()}`;
  const { personal, connection } = await addConnection();
  const started = await get(
    `/auth/google/start?address_id=${personal.id}`,
    session,
  );
  const location = new URL(started.headers.get("Location") ?? "");
  const state = location.searchParams.get("state") ?? "";
  const stateCookie = started.headers.getSetCookie()[0]?.split(";")[0] ?? "";
  const seen = fakeGoogle(google(personal.address));
  const back = await get(
    `/auth/google/callback?code=test-code&state=${state}`,
    `${session}; ${stateCookie}`,
  );
  return { started, location, back, seen, personal, connection };
}

describe("GET /auth/google/start", () => {
  it("sends the browser to Google for sending only, with consent, a state, and PKCE", async () => {
    const { started, location, personal } = await signIn((account) => ({
      account,
    }));
    expect(started.status).toBe(302);
    expect(location.origin + location.pathname).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth",
    );
    expect(location.searchParams.get("client_id")).toBe(
      "test-google-client-id",
    );
    expect(location.searchParams.get("scope")).toBe(
      "openid email https://www.googleapis.com/auth/gmail.send",
    );
    expect(location.searchParams.get("access_type")).toBe("offline");
    expect(location.searchParams.get("prompt")).toBe("consent");
    expect(location.searchParams.get("login_hint")).toBe(personal.address);
    expect(location.searchParams.get("code_challenge_method")).toBe("S256");
    expect(started.headers.getSetCookie()[0]).toContain("__Host-google=");
  });

  it("asks for the screen login first", async () => {
    const { personal } = await addConnection();
    const response = await get(`/auth/google/start?address_id=${personal.id}`);
    expect(response.headers.get("Location")).toBe(
      "/login?return=%2Fsettings%3Ftab%3Dconnections",
    );
  });

  it("does not start for a disconnected connection", async () => {
    const session = `__Host-session=${await addSession()}`;
    const { personal } = await addConnection("disconnected");
    const response = await get(
      `/auth/google/start?address_id=${personal.id}`,
      session,
    );
    expect(response.headers.get("Location")).toBe("/settings?tab=connections");
  });
});

describe("GET /auth/google/callback", () => {
  it("keeps the encrypted refresh token when the personal address itself signed in", async () => {
    const { back, seen, connection } = await signIn((account) => ({
      account: account.toUpperCase(),
    }));
    expect(back.headers.get("Location")).toBe(
      "/settings?tab=connections&send=ok",
    );
    expect(seen[0]).toContain("code_verifier=");
    const row = await withAppDb((db) => findMailConnection(db, connection.id));
    expect(row).toMatchObject({
      send_method: "gmail_api",
      send_status: "connected",
    });
    if (row?.send_secret === null || row?.send_secret === undefined)
      throw new Error("No secret.");
    const key = await importSecretKey(TEST_ENCRYPTION_KEY);
    expect(
      await decryptSecret(
        key,
        new Uint8Array(row.send_secret),
        SEND_SECRET_CONTEXT,
      ),
    ).toBe("test-refresh-token");
  });

  it("E04: does not connect another Google account", async () => {
    const { back, connection, personal } = await signIn(() => ({
      account: "other@gmail.example",
    }));
    expect(back.headers.get("Location")).toBe(
      `/settings?tab=connections&send=E04&address_id=${personal.id}`,
    );
    expect(
      (await withAppDb((db) => findMailConnection(db, connection.id)))
        ?.send_status,
    ).toBe("not_connected");
  });

  it("E05: does not connect when sending was not allowed", async () => {
    const { back } = await signIn((account) => ({
      account,
      noSendScope: true,
    }));
    expect(back.headers.get("Location")).toBe(
      "/settings?tab=connections&send=E05",
    );
  });

  it("E02: tells the user when Google refuses or cannot be reached", async () => {
    for (const google of [{ refused: true }, { down: true }]) {
      const { back } = await signIn((account) => ({ account, ...google }));
      expect(back.headers.get("Location")).toBe(
        "/settings?tab=connections&send=E02",
      );
    }
  });

  it("refuses a callback whose state does not match", async () => {
    const session = `__Host-session=${await addSession()}`;
    const response = await get(
      "/auth/google/callback?code=x&state=wrong",
      `${session}; __Host-google=right.verifier.addr_x`,
    );
    expect(response.headers.get("Location")).toBe("/settings?tab=connections");
  });
});
