import { edition } from "../../shared/tenant";
// Connecting sending from a personal Gmail address, when the user comes back
// from signing in with Google. The account that signed in must be the
// personal address itself (E04), so one Google account cannot send as
// another address. The refresh token is kept encrypted.
// This runs from the sign-in paths, not through runOperation, like the login.
// See docs/04_design/02_internal/02_external_interface.md「6-1. 送信をつなぐ（Googleのログイン連携）」 and
// docs/04_design/01_external/04_crud.md「2-3. 権限と設定」
import {
  GOOGLE_AUTHORIZE_URL,
  GOOGLE_SCOPES,
  grantFromCode,
} from "../../external/google";
import type { Clock } from "../../shared/clock";
import { encryptSecret, importSecretKey, sha256Hex } from "../../shared/crypto";
import { AuditLogId, newId, type AddressId } from "../../shared/ids";
import { findAddress } from "../../store/addresses";
import { insertAuditLog } from "../../store/audit-logs";
import { getDataStore } from "../../store/data-store";
import type { Db } from "../../store/db";
import {
  connectSending,
  findMailConnectionByAddress,
  type MailConnectionRow,
} from "../../store/mail-connections";
import { findSessionByTokenHash } from "../../store/sessions";

/** The encryption context of the refresh token. */
export const SEND_SECRET_CONTEXT = "mail_connections.send_secret";

type Deps = { db: Db; clock: Clock };

export type SendingTarget =
  | { kind: "ok"; address: string }
  | { kind: "unauthorized" }
  | { kind: "not_found" };

export type ConnectSendingOutcome =
  | { kind: "ok" }
  | { kind: "unauthorized" }
  | { kind: "not_found" }
  | { kind: "wrong_account"; address: string };

async function isLoggedIn(deps: Deps, sessionToken: string): Promise<boolean> {
  const session = findSessionByTokenHash(
    deps.db,
    await sha256Hex(sessionToken),
  );
  return session !== null && session.expires_at > deps.clock.now();
}

/** The connection of a personal address that still takes mail. */
function liveConnection(
  db: Db,
  addressId: AddressId,
): { address: string; connection: MailConnectionRow } | null {
  const address = findAddress(db, addressId);
  if (
    address === null ||
    address.kind !== "personal" ||
    address.status === "deleted"
  )
    return null;
  const connection = findMailConnectionByAddress(db, addressId);
  if (connection === null || connection.status === "disconnected") return null;
  return { address: address.address, connection };
}

/**
 * Whether the logged-in user may start connecting sending for this personal
 * address, and the address to suggest to Google. Runs inside the data store.
 */
export async function sendingTargetInStore(
  deps: Deps,
  input: { session_token: string; address_id: AddressId },
): Promise<SendingTarget> {
  if (!(await isLoggedIn(deps, input.session_token)))
    return { kind: "unauthorized" };
  const live = liveConnection(deps.db, input.address_id);
  return live === null
    ? { kind: "not_found" }
    : { kind: "ok", address: live.address };
}

/**
 * Keep the refresh token of the Google account that signed in, if it is the
 * personal address. Runs inside the data store.
 */
export async function connectSendingInStore(
  deps: Deps,
  input: {
    session_token: string;
    address_id: AddressId;
    account: string;
    secret: ArrayBuffer;
  },
): Promise<ConnectSendingOutcome> {
  if (!(await isLoggedIn(deps, input.session_token)))
    return { kind: "unauthorized" };
  const live = liveConnection(deps.db, input.address_id);
  if (live === null) return { kind: "not_found" };
  if (input.account.toLowerCase() !== live.address.toLowerCase())
    return { kind: "wrong_account", address: live.address };
  connectSending(deps.db, live.connection.id, {
    account: input.account.toLowerCase(),
    secret: input.secret,
  });
  insertAuditLog(deps.db, {
    id: newId(AuditLogId),
    at: deps.clock.now(),
    actor: "user",
    agent_id: null,
    action: "setting_changed",
    operation: null,
    result: "sending_connected",
    target_id: live.connection.id,
  });
  return { kind: "ok" };
}

/** Whether the Google sign-in for sending is set up. */
export function isGoogleSet(env: Env): boolean {
  return env.GOOGLE_CLIENT_ID !== "" && env.GOOGLE_CLIENT_SECRET !== "";
}

/**
 * Where to send the user to sign in with Google, or why not. Checks the login
 * and the personal address first.
 */
export async function startSending(
  env: Env,
  input: {
    session_token: string;
    address_id: AddressId;
    redirect_uri: string;
    state: string;
    code_challenge: string;
  },
): Promise<
  | { kind: "redirect"; url: string }
  | { kind: "unauthorized" }
  | { kind: "not_found" }
> {
  const target = await getDataStore(env).sendingTarget({
    session_token: input.session_token,
    address_id: input.address_id,
  });
  if (target.kind === "unauthorized") return { kind: "unauthorized" };
  if (target.kind === "not_found") return { kind: "not_found" };
  const url = new URL(GOOGLE_AUTHORIZE_URL);
  url.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
  url.searchParams.set("redirect_uri", input.redirect_uri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GOOGLE_SCOPES.join(" "));
  // A refresh token is given only with offline access, and again only when
  // the consent screen is shown, so it is always shown.
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("login_hint", target.address);
  url.searchParams.set("state", input.state);
  url.searchParams.set("code_challenge", input.code_challenge);
  url.searchParams.set("code_challenge_method", "S256");
  return { kind: "redirect", url: url.toString() };
}

export type CompleteSendingOutcome =
  | ConnectSendingOutcome
  /** Google could not be reached, or refused the code. */
  | { kind: "failed" }
  /** The user did not allow sending. */
  | { kind: "no_send_scope" };

/** Finish connecting sending with the code from Google's callback. */
export async function completeSending(
  env: Env,
  input: {
    session_token: string;
    address_id: AddressId;
    code: string;
    code_verifier: string;
    redirect_uri: string;
  },
): Promise<CompleteSendingOutcome> {
  let grant;
  try {
    grant = await grantFromCode(
      {
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
      },
      {
        code: input.code,
        code_verifier: input.code_verifier,
        redirect_uri: input.redirect_uri,
      },
    );
  } catch {
    // Google could not be reached or answered in a wrong form.
    return { kind: "failed" };
  }
  if (grant.kind === "refused") return { kind: "failed" };
  if (grant.kind === "no_send_scope") return grant;
  if (edition(env) === "hosted")
    return getDataStore(env).connectHostedSending({
      session_token: input.session_token,
      address_id: input.address_id,
      account: grant.account,
      token: grant.refresh_token,
    });
  const key = await importSecretKey(env.ENCRYPTION_KEY);
  const sealed = await encryptSecret(
    key,
    grant.refresh_token,
    SEND_SECRET_CONTEXT,
  );
  return getDataStore(env).connectSending({
    session_token: input.session_token,
    address_id: input.address_id,
    account: grant.account,
    secret: new Uint8Array(sealed).buffer,
  });
}
