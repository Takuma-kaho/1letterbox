// Connect an agent over OAuth, when the logged-in user allows it on the
// consent page. Each time the user allows, they pick the agent: a new one,
// named on the page, or an existing one to reconnect. The connection is that
// one allowance: its tokens carry the ID of its credential row, so one app
// can hold the agents of several of its accounts, one each.
// Reconnecting keeps the agent's addresses and settings. Its older OAuth
// connections stop working when the new connection is first used (see
// verifyAgentCredential), so a failure before the app has its new tokens leaves
// the old ones working. Only the logged-in user picks, so no
// agent can take over another by itself.
// A new agent may not take another agent's name, so two accounts of one app
// can be told apart on the consent page.
// One consent page makes one connection, even when its decision is sent
// twice (a double press): the second gets the first's connection, and goes
// back to the app the same way.
// Only self-hosted agents automatically receive personal mailbox rules.
// See docs/04_design/01_external/07_security.md「4-2. エージェント」 and
// docs/04_design/02_internal/02_external_interface.md「3-1. つなぎ方」
import type { Clock } from "../../shared/clock";
import { grantPersonalAddressesToNewAgent } from "./connected-view-rules";
import {
  DEFAULT_DAILY_SEND_LIMIT,
  DEFAULT_SEND_ATTACHMENT,
} from "../../shared/config";
import { sha256Hex } from "../../shared/crypto";
import {
  AgentId,
  AuditLogId,
  CredentialId,
  newId,
  type AgentId as AgentIdType,
  type CredentialId as CredentialIdType,
} from "../../shared/ids";
import { findAgent, insertAgent, listAgents } from "../../store/agents";
import {
  findConsentRedirect,
  findCredentialByConsentHash,
  findOauthCredential,
  insertCredential,
  listCredentialsWithoutApp,
  oauthAppOf,
  setConsentRedirect,
  setCredentialApp,
} from "../../store/agent-credentials";
import { insertAuditLog } from "../../store/audit-logs";
import { getDataStore, tenantOf } from "../../store/data-store";
import { accountLimits } from "../../store/limits";
import { systemClock } from "../../shared/clock";
import type { Db } from "../../store/db";
import { findSessionByTokenHash } from "../../store/sessions";
import type { OAuthApp } from "../auth/oauth-app";

/** Agent names are 1 to 50 characters, as on the register form of the home screen. */
const NAME_MAX = 50;

export type ConnectInput = {
  session_token: string;
  /** The hash of the consent page's one-time handle. */
  consent_hash: string;
  /** The app of the client being allowed. */
  app: OAuthApp;
  /** A new agent with the name typed on the page, or an existing agent. */
  agent:
    { kind: "new"; name: string } | { kind: "existing"; agent_id: AgentIdType };
};
export type ConnectOutcome =
  | { kind: "ok"; agent_id: AgentIdType; credential_id: CredentialIdType }
  | { kind: "unauthorized" }
  | { kind: "limit" }
  | { kind: "unavailable" }
  /** The picked agent does not exist or was revoked. */
  | { kind: "invalid" };

/** An agent the consent page offers to reconnect. */
export type ReconnectChoice = {
  agent_id: AgentIdType;
  name: string;
  suspended: boolean;
  /** Its newest OAuth connection came from the app being allowed. */
  same_app: boolean;
};

/** The agents that can be reconnected: every one not revoked, newest first. */
export async function reconnectChoices(env: Env, appKey: string) {
  const [agents, contract] = await Promise.all([
    getDataStore(env).reconnectChoices(appKey),
    accountLimits(env, tenantOf(env), systemClock.now()),
  ]);
  if (!contract) throw Error("Contract unavailable");
  const maximum = contract.edition === "hosted" ? contract.limits.agents : null;
  return { agents, limit: reachedLimit(maximum, () => agents.length) };
}

function reachedLimit(maximum: number | null | undefined, count: () => number) {
  return maximum != null && count() >= maximum ? maximum : null;
}

/** reconnectChoices, inside the data store. */
export function reconnectChoicesInStore(
  deps: { db: Db },
  appKey: string,
): ReconnectChoice[] {
  return listAgents(deps.db)
    .filter((a) => a.status !== "revoked")
    .map((a) => ({
      agent_id: a.id,
      name: a.name,
      suspended: a.status === "suspended",
      same_app: oauthAppOf(deps.db, a.id)?.app_key === appKey,
    }));
}

/** OAuth connections made before apps were recorded, by client ID. */
export function connectionsWithoutApp(
  env: Env,
): Promise<{ id: CredentialIdType; oauth_client_id: string }[]> {
  return getDataStore(env).connectionsWithoutApp();
}

/** connectionsWithoutApp, inside the data store. */
export function connectionsWithoutAppInStore(deps: {
  db: Db;
}): { id: CredentialIdType; oauth_client_id: string }[] {
  return listCredentialsWithoutApp(deps.db);
}

/** Record the apps of older OAuth connections, found from their clients. */
export function recordConnectionApps(
  env: Env,
  apps: readonly { id: CredentialIdType; app: OAuthApp }[],
): Promise<void> {
  return getDataStore(env).recordConnectionApps(apps);
}

/** recordConnectionApps, inside the data store. */
export function recordConnectionAppsInStore(
  deps: { db: Db },
  apps: readonly { id: CredentialIdType; app: OAuthApp }[],
): void {
  deps.db.transaction(() => {
    for (const { id, app } of apps) setCredentialApp(deps.db, id, app);
  });
}

/** Record that the user allowed an OAuth client. Runs inside the data store. */
export function connectOAuthAgent(
  env: Env,
  input: ConnectInput,
): Promise<ConnectOutcome> {
  return getDataStore(env).connectAgent(input);
}

/** connectOAuthAgent, inside the data store. */
export async function connectAgentInStore(
  deps: {
    db: Db;
    clock: Clock;
    maximum?: number | null;
    edition?: "hosted" | "self-hosted";
  },
  input: ConnectInput,
): Promise<ConnectOutcome> {
  const tokenHash = await sha256Hex(input.session_token);
  const now = deps.clock.now();
  return deps.db.transaction((): ConnectOutcome => {
    // The page checked the login when it was shown. It is checked again here,
    // because the decision comes in a later request.
    const session = findSessionByTokenHash(deps.db, tokenHash);
    if (session === null || session.expires_at <= now)
      return { kind: "unauthorized" };

    const done = findCredentialByConsentHash(deps.db, input.consent_hash);
    if (done !== null)
      return { kind: "ok", agent_id: done.agent_id, credential_id: done.id };

    if (input.agent.kind === "existing")
      return reconnect(deps.db, now, input, input.agent.agent_id);

    if (
      reachedLimit(
        deps.maximum,
        () => listAgents(deps.db).filter((a) => a.status !== "revoked").length,
      ) !== null
    )
      return { kind: "limit" };
    const agentId = newId(AgentId);
    insertAgent(deps.db, {
      id: agentId,
      name: agentName(
        input.agent.name.trim() === "" ? input.app.app_name : input.agent.name,
      ),
      status: "active",
      suspended_reason: null,
      links: "verified_only",
      auth_mails: "hidden",
      daily_send_limit: DEFAULT_DAILY_SEND_LIMIT,
      send_attachment: DEFAULT_SEND_ATTACHMENT,
      last_used_at: null,
      created_at: now,
      revoked_at: null,
    });
    const credentialId = insertOauthCredential(deps.db, now, agentId, input);
    if (deps.edition === "self-hosted")
      grantPersonalAddressesToNewAgent(deps.db, agentId, now);
    insertAuditLog(deps.db, {
      id: newId(AuditLogId),
      at: now,
      actor: "user",
      agent_id: agentId,
      action: "setting_changed",
      operation: null,
      result: "agent_connected",
      target_id: agentId,
    });
    return { kind: "ok", agent_id: agentId, credential_id: credentialId };
  });
}

/**
 * Give the new connection to an existing agent. Its other OAuth connections
 * are cut off by finishConnection, after the new one has its tokens; other
 * agents of the same app keep theirs. A suspended agent stays suspended
 * until the user resumes it.
 */
function reconnect(
  db: Db,
  now: number,
  input: ConnectInput,
  agentId: AgentIdType,
): ConnectOutcome {
  const agent = findAgent(db, agentId);
  if (agent === null || agent.status === "revoked") return { kind: "invalid" };
  const credentialId = insertOauthCredential(db, now, agentId, input);
  insertAuditLog(db, {
    id: newId(AuditLogId),
    at: now,
    actor: "user",
    agent_id: agentId,
    action: "setting_changed",
    operation: null,
    result: "agent_reconnected",
    target_id: agentId,
  });
  return { kind: "ok", agent_id: agentId, credential_id: credentialId };
}

function insertOauthCredential(
  db: Db,
  now: number,
  agentId: AgentIdType,
  input: ConnectInput,
): CredentialIdType {
  const id = newId(CredentialId);
  insertCredential(db, {
    id,
    agent_id: agentId,
    method: "oauth",
    key_hash: null,
    oauth_client_id: null,
    app_name: input.app.app_name,
    app_key: input.app.app_key,
    consent_hash: input.consent_hash,
    created_at: now,
  });
  return id;
}

/**
 * When the app swaps the code for its first tokens: whether the connection
 * still exists (a later reconnect of the same agent may have cut it off).
 * The redirect is forgotten, as its code is used.
 */
export function exchangeConnection(
  env: Env,
  credentialId: CredentialIdType,
): Promise<boolean> {
  return getDataStore(env).exchangeConnection(credentialId);
}

/** exchangeConnection, inside the data store. */
export function exchangeConnectionInStore(
  deps: { db: Db },
  credentialId: CredentialIdType,
): boolean {
  if (findOauthCredential(deps.db, credentialId) === null) return false;
  setConsentRedirect(deps.db, credentialId, null);
  return true;
}

/** How long a second decision from the same consent page gets the first's redirect. */
export const CONSENT_REDIRECT_MS = 60_000;

/** Record where the consent page sent the browser for a connection. */
export function rememberConsentRedirect(
  env: Env,
  credentialId: CredentialIdType,
  redirect: string,
): Promise<void> {
  return getDataStore(env).rememberConsentRedirect(credentialId, redirect);
}

/** rememberConsentRedirect, inside the data store. */
export function rememberConsentRedirectInStore(
  deps: { db: Db },
  credentialId: CredentialIdType,
  redirect: string,
): void {
  setConsentRedirect(deps.db, credentialId, redirect);
}

/**
 * The first decision of a consent page: "none" if it made no connection,
 * "pending" while it is still being finished, or the redirect it sent.
 */
export type EarlierDecision =
  { kind: "none" } | { kind: "pending" } | { kind: "done"; redirect: string };

/** What the first decision of a consent page did, by its handle's hash. */
export function earlierDecision(
  env: Env,
  consentHash: string,
): Promise<EarlierDecision> {
  return getDataStore(env).earlierDecision(consentHash);
}

/** earlierDecision, inside the data store. */
export function earlierDecisionInStore(
  deps: { db: Db; clock: Clock },
  consentHash: string,
): EarlierDecision {
  const found = findConsentRedirect(deps.db, consentHash);
  if (
    found === null ||
    found.created_at < deps.clock.now() - CONSENT_REDIRECT_MS
  )
    return { kind: "none" };
  return found.consent_redirect === null
    ? { kind: "pending" }
    : { kind: "done", redirect: found.consent_redirect };
}

/**
 * Whether a new agent's name is taken by an agent not revoked. A decision
 * already made on this consent page is not refused again.
 */
export function isNewNameTaken(
  env: Env,
  input: { name: string; consent_hash: string },
): Promise<boolean> {
  return getDataStore(env).isNewNameTaken(input);
}

/** isNewNameTaken, inside the data store. */
export function isNewNameTakenInStore(
  deps: { db: Db },
  input: { name: string; consent_hash: string },
): boolean {
  if (findCredentialByConsentHash(deps.db, input.consent_hash) !== null)
    return false;
  const name = agentName(input.name);
  return listAgents(deps.db).some(
    (a) => a.status !== "revoked" && a.name === name,
  );
}

/** A name trimmed to the agent name limit. A blank name becomes "Agent". */
export function agentName(name: string): string {
  const trimmed = name.trim();
  return trimmed === ""
    ? "Agent"
    : Array.from(trimmed).slice(0, NAME_MAX).join("");
}
