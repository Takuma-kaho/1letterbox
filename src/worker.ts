// The Worker's entry points. This is the only file allowed to import from every
// module, so it can wire the parts together and hand them to the entries.
// See docs/04_design/02_internal/00_internal_design.md「3-1. モジュールの分け方」 and
// 「4-1. 入ってくる道」
import {
  GrantType,
  OAuthError,
  OAuthProvider,
} from "@cloudflare/workers-oauth-provider";
import { handleApi } from "./entry/api/handle-api";
import { AUTHORIZE_PATH, handleConsent } from "./entry/auth/handle-consent";
import { handleAuth } from "./entry/auth/handle-auth";
import { handleFileLink } from "./entry/files/handle-file-link";
import {
  connectSendingInStore,
  isGoogleSet,
  sendingTargetInStore,
  type ConnectSendingOutcome,
  type SendingTarget,
} from "./ops/connections/connect-sending";
import { handleGoogle } from "./entry/auth/handle-google";
import { agentRoute } from "./ops/auth/route";
import { hostedWeb } from "./entry/web/hosted";
import { personalFiles } from "./store/personal-files";
import { frameKey, personalKey } from "./store/personal-key";
import { issueGrant, readGrant } from "./ops/mails/hosted-links";
import { directory } from "./store/directory";
import { handleWeb } from "./entry/web/handle-web";
import { receiveEmail } from "./entry/email/receive-email";
import { runScheduled } from "./entry/scheduled/run-scheduled";
import { credentialOf, handleMcp } from "./entry/mcp/handle-mcp";
import { cloudflareEmailSender } from "./external/email-service";
import { fetchLatestRelease } from "./external/github";
import { githubUpdater } from "./external/github-update";
import { gmailSender } from "./external/google";
import {
  servicesWithDomainsInStore,
  type ServiceDomains,
} from "./ops/receive/risk";
import {
  connectAgentInStore,
  connectionsWithoutAppInStore,
  earlierDecisionInStore,
  exchangeConnection,
  exchangeConnectionInStore,
  isNewNameTakenInStore,
  reconnectChoicesInStore,
  rememberConsentRedirectInStore,
  recordConnectionAppsInStore,
  type EarlierDecision,
  type ReconnectChoice,
  type ConnectInput,
  type ConnectOutcome,
} from "./ops/agents/connect-agent";
import type { OAuthApp } from "./ops/auth/oauth-app";
import {
  checkSessionInStore,
  loginInStore,
  type LoginInput,
  type LoginOutcome,
} from "./ops/auth/login";
import {
  findAttachmentForSessionInStore,
  findMailRawKeyForHtmlInStore,
  type AttachmentLookupOutcome,
  type MailHtmlLookupOutcome,
} from "./ops/mails/manage-mails";
import {
  findAvatarForSessionInStore,
  type AvatarLookupOutcome,
} from "./ops/agents/manage-agents";
import {
  exportInStore,
  type ExportCall,
  type ExportOutcome,
} from "./ops/settings/export-data";
import { createNotifier } from "./ops/notifications/notify";
import { RateLimiter } from "./ops/core/rate-limiter";
import type { VapidKeys } from "./external/web-push";
import type { Notifier } from "./shared/notice";
import { runJobsInStore, type ScheduledJobs } from "./ops/core/expiry";
import {
  decideRecipientInStore,
  saveConfirmCodeInStore,
  type RecipientDecision,
} from "./ops/receive/receive-mail";
import { OPERATIONS } from "./ops/core/registry";
import {
  storeReceivedMailInStore,
  type MailRecord,
} from "./ops/receive/store-mail";
import {
  checkAgentCredential,
  executeOperation,
  verifyAgentCredential,
  type ExecutorDeps,
  type McpCredential,
  type OperationCall,
  type OperationOutcome,
} from "./ops/core/run-operation";
import { handleQueueBatch } from "./pipeline/handle-queue-batch";
import { STAGES } from "./pipeline/stages";
import { edition } from "./shared/tenant";
import { systemClock } from "./shared/clock";
import { UPSTREAM_REPO } from "./shared/version";
import type {
  AddressId,
  CredentialId,
  MailConnectionId,
  MailId,
} from "./shared/ids";
import { DataStore as StoreBase } from "./store/data-store";
import { Waiters } from "./store/waiters";
import { markConnectionReceived } from "./store/mail-connections";
import { mailExists } from "./store/mails";
import { recordMailFailure } from "./ops/receive/mail-failure";

// Only expose operations whose storage dependencies are already scoped.
const hostedNames = new Set([
  "list_sessions",
  "revoke_session",
  "get_my_permissions",
  "list_logs",
  "list_my_logs",
  "list_mails",
  "list_all_mails",
  "get_home_summary",
  "get_agent",
  "get_attachment",
  "read_any_mail",
  "read_mail",
  "export_data",
  "set_agent_avatar",
  "set_profile_avatar",
  "revoke_agent",
]);
const hostedOperations = new Map(
  [...OPERATIONS].filter(([name]) => hostedNames.has(name)),
);
function operationsFor(env: Env) {
  return edition(env) === "hosted" ? hostedOperations : OPERATIONS;
}
const MCP_PATH = "/mcp";

/**
 * The OAuth library sits in front of everything. It serves the OAuth
 * endpoints and checks tokens for /mcp. Tokens it did not issue are tried as
 * agent keys. Everything else goes to the default handler.
 * It needs the full URL of /mcp, so one is made per origin the Worker is
 * reached at.
 */
const providers = new Map<string, OAuthProvider<Env>>();

function providerFor(origin: string): OAuthProvider<Env> {
  const existing = providers.get(origin);
  if (existing !== undefined) return existing;
  const resource = `${origin}${MCP_PATH}`;
  const provider = new OAuthProvider<Env>({
    apiRoute: MCP_PATH,
    apiHandler: {
      async fetch(request, env, ctx) {
        const credential = credentialOf(ctx.props);
        const scoped = await agentRoute(env, credential);
        if (!scoped)
          return new Response(null, {
            status: 401,
            headers: { "WWW-Authenticate": "Bearer" },
          });
        return handleMcp(request, scoped, credential, operationsFor(scoped));
      },
    },
    defaultHandler: {
      async fetch(request, env, ctx) {
        if (edition(env) === "hosted") return hostedWeb(request, env);
        const { pathname } = new URL(request.url);
        if (pathname.startsWith("/api/")) return handleApi(request, env);
        const file = await handleFileLink(request, env, systemClock.now());
        if (file !== null) return file;
        return (
          (await handleConsent(request, env, env.OAUTH_PROVIDER, (work) =>
            ctx.waitUntil(work),
          )) ??
          (await handleAuth(request, env)) ??
          (await handleGoogle(request, env)) ??
          (await handleWeb(request, env)) ??
          new Response(null, { status: 404 })
        );
      },
    },
    authorizeEndpoint: AUTHORIZE_PATH,
    tokenEndpoint: "/oauth/token",
    clientRegistrationEndpoint: "/oauth/register",
    // Muse connected with these in stage 1.
    allowPrivateUseRedirectUris: true,
    clientIdMetadataDocumentEnabled: true,
    resourceMetadata: {
      resource,
      authorization_servers: [origin],
      resource_name: "1LetterBox",
    },
    // A code whose connection a later reconnect cut off gets no tokens.
    tokenExchangeCallback: async ({ grantType, props, env }) => {
      const credential = credentialOf(props);
      if (edition(env) === "hosted") {
        const scoped = await agentRoute(env, credential);
        if (
          !scoped ||
          credential?.method !== "oauth" ||
          !("credential_id" in credential) ||
          !(await verifyAgentCredential(scoped, credential))
        )
          throw new OAuthError("invalid_grant", {
            description: "Invalid connection.",
          });
        env = scoped;
      }
      if (grantType !== GrantType.AUTHORIZATION_CODE) return;
      if (
        credential?.method === "oauth" &&
        "credential_id" in credential &&
        !(await exchangeConnection(env, credential.credential_id))
      )
        throw new OAuthError("invalid_grant", {
          description: "This connection was replaced. Connect again.",
        });
    },
    resolveExternalToken: async ({ token, env }) => {
      const credential: McpCredential = { method: "key", key: token };
      const scoped = await agentRoute(env, credential);
      return scoped && (await verifyAgentCredential(scoped, credential))
        ? { props: credential, audience: resource }
        : null;
    },
  });
  providers.set(origin, provider);
  return provider;
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    if (edition(env) === "hosted") directory(env);
    return providerFor(new URL(request.url).origin).fetch(request, env, ctx);
  },
  async email(message, env) {
    if (edition(env) === "hosted")
      throw new Error("Hosted mail routing unavailable");
    return receiveEmail(message, env);
  },
  async queue(batch, env) {
    if (edition(env) === "hosted") throw new Error("Hosted queue unavailable");
    return handleQueueBatch(batch, env, STAGES);
  },
  async scheduled(controller, env) {
    if (edition(env) === "self-hosted") await runScheduled(controller, env);
  },
} satisfies ExportedHandler<Env>;

/**
 * The data store with the operations wired in. Calls sent by runOperation
 * arrive at `execute` and run through the common flow here.
 */
/** The VAPID keys, when both are set. Browser notices need them. */
function vapidKeysOf(env: Env): VapidKeys | null {
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey } = env;
  return publicKey === undefined ||
    publicKey === "" ||
    privateKey === undefined ||
    privateKey === ""
    ? null
    : { public_key: publicKey, private_key: privateKey };
}

export class DataStore extends StoreBase {
  readonly #rateLimiter = new RateLimiter(systemClock);
  /** Calls waiting for a code or an approval, in this object's memory. */
  readonly #waiters = new Waiters();

  verify(credential: McpCredential): Promise<boolean> {
    return checkAgentCredential(
      { db: this.db, clock: systemClock },
      credential,
    );
  }

  downloadGrant(handle: string) {
    if (!this.owner()) return null;
    return readGrant(this.db, this.ctx.storage.kv, handle, systemClock.now());
  }

  async execute(call: OperationCall): Promise<OperationOutcome> {
    return executeOperation(await this.#executorDeps(), call);
  }

  /** export_data: answered with the file itself when it succeeds. */
  async exportData(call: ExportCall): Promise<ExportOutcome> {
    return exportInStore(await this.#executorDeps(), call);
  }

  async #executorDeps(): Promise<ExecutorDeps> {
    const id = this.owner();
    if (edition(this.env) === "hosted" && !id)
      throw new Error("Incorrect store");
    const kv = this.ctx.storage.kv;
    const key = id
      ? await personalKey(kv, this.env, id)
      : this.env.ENCRYPTION_KEY;
    return {
      db: this.db,
      clock: systemClock,
      rateLimiter: this.#rateLimiter,
      operations: operationsFor(this.env),
      config: {
        address_domain: this.env.ADDRESS_DOMAIN,
        encryption_key: key,
        files: id ? personalFiles(this.env.FILES, id) : this.env.FILES,
        notifier: this.#notifier(key),
        ...(id
          ? {
              frame_key: await frameKey(this.env, id),
              issue_link: (actor, attachment, expires) =>
                issueGrant(this.env, kv, id, actor, attachment, expires),
            }
          : {}),
        ...(edition(this.env) === "self-hosted"
          ? { github_updater: githubUpdater() }
          : {}),
        ...(deliversFilesAsLinks(this.env)
          ? { attachment_delivery: "url" as const }
          : {}),
        ...(vapidKeysOf(this.env) === null
          ? {}
          : { web_push_key: this.env.VAPID_PUBLIC_KEY }),
        ...(this.env.EMAIL === undefined
          ? {}
          : { emailSender: cloudflareEmailSender(this.env.EMAIL) }),
        ...(isGoogleSet(this.env)
          ? {
              personalSender: gmailSender({
                client_id: this.env.GOOGLE_CLIENT_ID,
                client_secret: this.env.GOOGLE_CLIENT_SECRET,
              }),
            }
          : {}),
      },
      waiter: this.#waiters,
    };
  }

  login(input: LoginInput): Promise<LoginOutcome> {
    return loginInStore(
      {
        db: this.db,
        clock: systemClock,
        rateLimiter: this.#rateLimiter,
        github: {
          client_id: this.env.GITHUB_CLIENT_ID,
          client_secret: this.env.GITHUB_CLIENT_SECRET,
        },
        allowed_login: this.env.ALLOWED_GITHUB_LOGIN,
      },
      input,
    );
  }

  checkSession(sessionToken: string): Promise<boolean> {
    return checkSessionInStore(
      { db: this.db, clock: systemClock },
      sessionToken,
    );
  }

  findAttachmentForSession(input: {
    session_token: string;
    attachment_id: string;
  }): Promise<AttachmentLookupOutcome> {
    return findAttachmentForSessionInStore(
      { db: this.db, clock: systemClock },
      input,
    );
  }

  findMailRawKeyForHtml(input: { mail_id: string }): MailHtmlLookupOutcome {
    return findMailRawKeyForHtmlInStore({ db: this.db }, input);
  }

  findAvatarForSession(input: {
    session_token: string;
    agent_id: string;
  }): Promise<AvatarLookupOutcome> {
    return findAvatarForSessionInStore(
      { db: this.db, clock: systemClock },
      input,
    );
  }

  connectAgent(input: ConnectInput): Promise<ConnectOutcome> {
    return connectAgentInStore({ db: this.db, clock: systemClock }, input);
  }

  reconnectChoices(appKey: string): ReconnectChoice[] {
    return reconnectChoicesInStore({ db: this.db }, appKey);
  }

  exchangeConnection(credentialId: CredentialId): boolean {
    return exchangeConnectionInStore({ db: this.db }, credentialId);
  }

  rememberConsentRedirect(credentialId: CredentialId, redirect: string): void {
    rememberConsentRedirectInStore({ db: this.db }, credentialId, redirect);
  }

  earlierDecision(consentHash: string): EarlierDecision {
    return earlierDecisionInStore(
      { db: this.db, clock: systemClock },
      consentHash,
    );
  }

  isNewNameTaken(input: { name: string; consent_hash: string }): boolean {
    return isNewNameTakenInStore({ db: this.db }, input);
  }

  connectionsWithoutApp(): { id: CredentialId; oauth_client_id: string }[] {
    return connectionsWithoutAppInStore({ db: this.db });
  }

  recordConnectionApps(
    apps: readonly { id: CredentialId; app: OAuthApp }[],
  ): void {
    recordConnectionAppsInStore({ db: this.db }, apps);
  }

  sendingTarget(input: {
    session_token: string;
    address_id: AddressId;
  }): Promise<SendingTarget> {
    return sendingTargetInStore({ db: this.db, clock: systemClock }, input);
  }

  connectSending(input: {
    session_token: string;
    address_id: AddressId;
    account: string;
    secret: ArrayBuffer;
  }): Promise<ConnectSendingOutcome> {
    return connectSendingInStore({ db: this.db, clock: systemClock }, input);
  }

  decideRecipient(to: string): RecipientDecision {
    return decideRecipientInStore({ db: this.db, clock: systemClock }, to);
  }

  saveConfirmCode(connectionId: MailConnectionId, sealed: ArrayBuffer): void {
    saveConfirmCodeInStore({ db: this.db }, connectionId, sealed);
  }

  /** Forwarded mail with a valid ARC chain came through this connection. */
  markConnectionReceived(connectionId: MailConnectionId, at: number): void {
    markConnectionReceived(this.db, connectionId, at);
  }

  isMailStored(mailId: MailId): boolean {
    return mailExists(this.db, mailId);
  }

  servicesWithDomains(): ServiceDomains[] {
    return servicesWithDomainsInStore({ db: this.db });
  }

  /** A stage gave up on this mail after its retries (W10). */
  recordMailFailure(mailId: MailId): void {
    recordMailFailure({ db: this.db, clock: systemClock }, mailId);
  }

  /** Wake the get_code calls waiting for a code at this address. */
  wakeAddress(addressId: AddressId): void {
    this.#waiters.wake(`address:${addressId}`);
  }

  /** The scheduled jobs. Calls they end are woken here. */
  runScheduledJobs(jobs: ScheduledJobs): Promise<void> {
    return runJobsInStore(
      {
        db: this.db,
        files: this.env.FILES,
        clock: systemClock,
        waiter: this.#waiters,
        notifier: this.#notifier(),
        checkLatestRelease: () => fetchLatestRelease(UPSTREAM_REPO),
        updates: {
          encryption_key: this.env.ENCRYPTION_KEY,
          updater: githubUpdater(),
        },
      },
      jobs,
    );
  }

  #notifier(key = this.env.ENCRYPTION_KEY): Notifier {
    return createNotifier({
      db: this.db,
      clock: systemClock,
      encryption_key: key,
      vapid: vapidKeysOf(this.env),
      fetch: (input, init) => fetch(input, init),
    });
  }

  storeReceivedMail(record: MailRecord): void {
    storeReceivedMailInStore({ db: this.db, clock: systemClock }, record);
  }
}

/** Whether received files go to agents as links (ATTACHMENT_DELIVERY=url). */
function deliversFilesAsLinks(env: Env): boolean {
  const delivery: string = env.ATTACHMENT_DELIVERY;
  return delivery === "url";
}
