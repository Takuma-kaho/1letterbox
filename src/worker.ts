import { notifyExpiry } from "./ops/settings/expiry-notice";
import { WorkerEntrypoint } from "cloudflare:workers";
import { confirmClosure, reflect, Snapshot } from "./ops/settings/billing";
import { planPaused } from "./store/plan-pauses";
import { storeName } from "./store/data-store";
import {
  closeAccount,
  sweepErased,
  requestWithdrawal,
  pendingWithdrawal,
  retryWithdrawals,
} from "./store/erasure";
import { REPLY_WINDOW_MS } from "./shared/config";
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
  SEND_SECRET_CONTEXT,
  isGoogleSet,
  sendingTargetInStore,
  type ConnectSendingOutcome,
  type SendingTarget,
} from "./ops/connections/connect-sending";
import { handleGoogle } from "./entry/auth/handle-google";
import { agentRoute } from "./ops/auth/route";
import { admit, type Admission } from "./ops/auth/onboard";
import { challenge, prove, remember, device } from "./ops/auth/device";
import { getUser } from "./store/users";
import { findSessionByTokenHash } from "./store/sessions";
import { sha256Hex as sessionHash } from "./shared/crypto";
import { hostedEntry } from "./entry/auth/hosted-entry";
import { subscription } from "./ops/settings/subscription";
import { purgeSteps } from "./store/registration";
import { hostedWeb } from "./entry/web/hosted";
import { accountLimits } from "./store/limits";
import { SCREEN_API } from "./shared/screen-api";
import {
  findCredentialByKeyHash,
  findCredentialByConsentHash,
  discardOauthCredential,
  deleteCredentialsByAgent,
} from "./store/agent-credentials";
import { revokeAgent as revokeKeyAgent } from "./store/agents";
import { registerAccessRoute, pruneAccessRoutes } from "./store/access-routes";
import { accountStatus, directory, recipientOwner } from "./store/directory";
import { decryptSecret, encryptSecret, importSecretKey } from "./shared/crypto";
import { CONFIRM_CODE_CONTEXT } from "./ops/connections/mail-connections";
import {
  hostedExpiry,
  scheduleRecovery,
  schedule,
  ensureRetention,
} from "./ops/core/hosted-expiry";
import { PIPELINE_RETRIES } from "./shared/config";
import { logEvent, errorNameOf } from "./shared/logger";
import { queueSweep } from "./ops/receive/receipt-cleanup";
import {
  currentJob,
  forwardingVersion,
  receiptRecipient,
  receiptDeadline,
  saveReceipt,
  RETRY_MS,
  type Receipt,
} from "./store/receipts";
import type { HostedJob, MailJob } from "./shared/mail-job";
import { personalFiles } from "./store/personal-files";
import { codeContext } from "./store/codes";
import { Db } from "./store/db";
import { protectExistingRules } from "./store/private-attachment-rules";
import { MailView, sealMail } from "./store/mail-content";
import { mailKeys } from "./store/mail-keys";
import { frameKey, personalKey } from "./store/personal-key";
import { issueGrant, readGrant } from "./ops/mails/hosted-links";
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
import { setSenderKind } from "./ops/addresses/manage-addresses";
import { decisionOperations } from "./ops/approvals/approve";
import {
  installAddressOutbox,
  publishAddresses,
  claimRecipient,
  releaseCandidates,
} from "./store/address-routes";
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
  UserId,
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
  "send_mail",
  "list_mail_connections",
  "connect_mail",
  "regenerate_forward_address",
  "disconnect_mail",
  "disconnect_sending",
  "allow_personal_sender",
  "add_personal_send_rule",
  "list_approvals",
  "list_my_waits",
  "list_addresses",
  "create_address",
  "create_agent_address",
  "pause_address",
  "resume_address",
  "delete_address",
  "transfer_agent_address",
  "share_agent_address",
  "unshare_agent_address",
  "transfer_address",
  "share_address",
  "unshare_address",
  "register_service",
  "unregister_service",
  "list_ledger",
  "add_address_service",
  "update_address_service",
  "remove_address_service",
  "register_agent",
  "rename_agent",
  "hide_agent",
  "unhide_agent",
  "pause_agent",
  "resume_agent",
  "suspend_self",
  "rename_profile",
  "change_locale",
  "change_agent_permission",
  "list_notification_targets",
  "add_notification_target",
  "remove_notification_target",
  "test_notification",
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
  "get_code",
  "release_quarantined",
  "discard_quarantined",
  "restore_quarantined",
  "add_service_domain",
  "set_mail_hidden",
  "delete_mail",
  "restore_mail",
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
// Hosted Web exposes this user action only. Agent approval inputs must
// not persist a raw sender until the corresponding tool supports sealing.
hostedOperations.set(setSenderKind.name, {
  ...setSenderKind,
  actors: ["user"],
});
for (const op of decisionOperations((name) => hostedOperations.get(name)))
  hostedOperations.set(op.name, op);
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
        if (edition(env) === "hosted")
          return env.HOSTED_APP_ORIGIN
            ? hostedEntry(request, env, (work) => ctx.waitUntil(work))
            : hostedWeb(request, env);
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
          !(await verifyAgentCredential(scoped, credential, "exchange"))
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

// Named service binding only. No public HTTP route accepts a plan.
export class ContractUpdates extends WorkerEntrypoint<Env> {
  async sync(input: unknown) {
    const snapshot = Snapshot.parse(input);
    if (edition(this.env) !== "hosted" || !this.env.BILLING)
      throw Error("Missing binding");
    const status = await accountStatus(this.env, snapshot.owner);
    if (status === "suspended") return true;
    if (status !== "active") throw Error("Contract account unavailable");
    return this.env.DATA_STORE.getByName(
      storeName({ edition: "hosted", user_id: snapshot.owner }),
    ).syncContract(snapshot);
  }
}
export default {
  async fetch(request, env, ctx): Promise<Response> {
    if (edition(env) === "hosted") {
      directory(env);
      if (
        env.HOSTED_APP_ORIGIN &&
        (!env.HOSTED_APP_ORIGIN.startsWith("https://") ||
          new URL(request.url).origin !== env.HOSTED_APP_ORIGIN)
      )
        return new Response(null, { status: 403 });
    }
    return providerFor(new URL(request.url).origin).fetch(request, env, ctx);
  },
  async email(message, env) {
    return receiveEmail(message, env);
  },
  async queue(batch, env) {
    return handleQueueBatch(batch, env, STAGES);
  },
  async scheduled(controller, env) {
    if (edition(env) === "self-hosted") await runScheduled(controller, env);
    else if (env.HOSTED_APP_ORIGIN) {
      await purgeSteps(env);
      await retryWithdrawals(env);
      await sweepErased(env);
    }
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

  verify(
    credential: McpCredential,
    phase: "exchange" | "use" = "use",
  ): Promise<boolean> {
    return checkAgentCredential(
      { db: this.db, clock: systemClock },
      credential,
      phase,
      () => this.#afterOperation(true),
    );
  }

  async #afterOperation(revoked: boolean) {
    const owner = this.owner();
    if (!owner) return;
    if (revoked)
      await pruneAccessRoutes(
        this.env,
        owner,
        this.db,
        this.ctx.storage.kv,
        systemClock.now(),
      );
    await this.#schedule();
  }

  async mailFileKey(path: string, version?: number) {
    const owner = this.owner();
    if (!owner) throw new Error("Missing owner");
    return (await mailKeys(this.ctx.storage.kv, this.env, owner)).file(
      path,
      version,
    );
  }

  #protectedRules = false;
  async #mailDb() {
    const owner = this.owner();
    if (!owner) throw new Error("Missing owner");
    const keys = await mailKeys(this.ctx.storage.kv, this.env, owner);
    if (!this.#protectedRules) {
      await protectExistingRules(this.db, keys);
      this.#protectedRules = true;
    }
    return new Db(this.ctx.storage, new MailView(keys));
  }

  async downloadGrant(handle: string) {
    if (!this.owner()) return null;
    return readGrant(await this.#mailDb(), this.ctx.storage.kv, handle);
  }

  async execute(call: OperationCall): Promise<OperationOutcome> {
    const revoke =
      call.channel === "api" &&
      (call.operation === "revoke_session" ||
        call.operation === "revoke_agent");
    // The UI reads these two views before revoking access. None of the four
    // operations returns mail, so a retention outage must not block them.
    const accessOnly =
      revoke ||
      (call.channel === "api" &&
        (call.operation === "list_sessions" || call.operation === "get_agent"));
    try {
      const deps = await this.#executorDeps(accessOnly);
      if (!deps) return { kind: "failed" };
      const sync = [
        "create_address",
        "create_agent_address",
        "delete_address",
        "approve",
        "connect_mail",
        "regenerate_forward_address",
        "disconnect_mail",
      ].includes(call.operation)
        ? this.owner()
        : null;
      let candidate: string | undefined;
      if (sync) {
        installAddressOutbox(this.db);
        if (
          [
            "create_address",
            "create_agent_address",
            "connect_mail",
            "regenerate_forward_address",
          ].includes(call.operation)
        )
          deps.config.claim_address = async (address) => {
            if (!(await claimRecipient(this.env, sync, address))) return false;
            candidate = address;
            return true;
          };
      }
      let outcome: OperationOutcome;
      let published = true;
      try {
        outcome = await executeOperation(deps, call);
        if (
          deps.config.limits?.edition === "hosted" &&
          outcome.kind === "result" &&
          outcome.result.status === "rate_limited"
        )
          logEvent("hosted_throttled", { count: 1 });
      } finally {
        if (sync) published = await this.#flushAddresses(sync, candidate);
      }
      if (!published) return { kind: "failed" };
      const owner = this.owner();
      if (
        owner &&
        call.operation === "register_agent" &&
        outcome.kind === "result" &&
        outcome.result.status === "ok"
      ) {
        const issued = SCREEN_API.register_agent.output.safeParse(
          outcome.result.data,
        );
        if (issued.success) {
          const { agent_id, key } = issued.data;
          const credential = findCredentialByKeyHash(
            this.db,
            await sessionHash(key),
          );
          if (!credential || credential.agent_id !== agent_id)
            return { kind: "failed" };
          try {
            await registerAccessRoute(
              this.env,
              { db: this.db, kv: this.ctx.storage.kv },
              owner,
              { kind: "key", target: credential.id },
              key,
            );
          } catch {
            this.db.transaction(() => {
              deleteCredentialsByAgent(this.db, agent_id);
              revokeKeyAgent(this.db, agent_id, systemClock.now());
            });
            return { kind: "failed" };
          }
        }
      }
      return outcome;
    } finally {
      await this.#afterOperation(revoke);
    }
  }

  /** export_data: answered with the file itself when it succeeds. */
  async exportData(call: ExportCall): Promise<ExportOutcome> {
    const deps = await this.#executorDeps();
    return deps ? exportInStore(deps, call) : { kind: "failed" };
  }

  async #executorDeps(accessOnly = false): Promise<ExecutorDeps | null> {
    const id = this.owner();
    if (edition(this.env) === "hosted" && !id)
      throw new Error("Incorrect store");
    const limits = await accountLimits(
      this.env,
      id ? { edition: "hosted", user_id: id } : { edition: "self-hosted" },
      systemClock.now(),
    );
    if (!limits || (!accessOnly && !(await this.#canReadMail()))) return null;
    const kv = this.ctx.storage.kv;
    const key = id
      ? await personalKey(kv, this.env, id)
      : this.env.ENCRYPTION_KEY;
    const db = id ? await this.#mailDb() : this.db;
    return {
      db,
      ...(id
        ? {
            active: () =>
              accountStatus(this.env, id).then((status) => status === "active"),
          }
        : {}),
      clock: systemClock,
      rateLimiter: this.#rateLimiter,
      operations: operationsFor(this.env),
      config: {
        limits,
        sendingPaused:
          !!id &&
          this.env.HOSTED_SEND_MODE !== undefined &&
          this.env.HOSTED_SEND_MODE !== "enabled",
        address_domain: this.env.ADDRESS_DOMAIN,
        encryption_key: key,
        files: id
          ? personalFiles(this.env.FILES, id, (path, v) =>
              this.mailFileKey(path, v),
            )
          : this.env.FILES,
        notifier: this.#notifier(key, db),
        ...(id
          ? {
              frame_key: await frameKey(this.env, id),
              issue_link: (actor, attachment, expires) =>
                issueGrant(
                  this.env,
                  { db: this.db, kv },
                  id,
                  actor,
                  attachment,
                  expires,
                ),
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
          : {
              emailSender: cloudflareEmailSender(
                this.env.EMAIL,
                id ? { maxRetries: 0 } : {},
              ),
            }),
        ...(isGoogleSet(this.env)
          ? {
              personalSender: gmailSender(
                {
                  client_id: this.env.GOOGLE_CLIENT_ID,
                  client_secret: this.env.GOOGLE_CLIENT_SECRET,
                },
                { hosted: !!id },
              ),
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

  async eraseClosed(id: UserId) {
    if (
      edition(this.env) !== "hosted" ||
      !this.ctx.id.equals(
        this.env.DATA_STORE.idFromName(
          storeName({ edition: "hosted", user_id: id }),
        ),
      ) ||
      (await accountStatus(this.env, id)) !== "closed"
    )
      return false;
    await this.ctx.blockConcurrencyWhile(async () => {
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll();
    });
    return true;
  }
  async syncContract(s: Snapshot) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const owner = this.owner();
      if (!owner || owner !== s.owner) throw Error("Missing contract owner");
      await reflect(
        this.env,
        owner,
        { db: this.db, kv: this.ctx.storage.kv },
        s,
      );
      await this.#schedule();
      return true;
    });
  }
  async withdraw(session: string, id: UserId) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const current = findSessionByTokenHash(
        this.db,
        await sessionHash(session),
      );
      if (
        !current ||
        current.expires_at <= systemClock.now() ||
        this.owner() !== id
      )
        return false;
      if (!(await requestWithdrawal(this.env, id))) return false;
      await this.#completeWithdrawal(id);
      return true;
    });
  }
  async retryWithdrawal(id: UserId) {
    return this.ctx.blockConcurrencyWhile(async () => {
      if (this.owner() !== id || !(await pendingWithdrawal(this.env, id)))
        return;
      await this.#completeWithdrawal(id);
    });
  }
  async #completeWithdrawal(id: UserId) {
    try {
      await confirmClosure(this.env, id, this.ctx.storage.kv);
      await closeAccount(this.env, id);
    } catch (error) {
      // Already accepted and signed out. Scheduled work owns the retry.
      logEvent("scheduled_failed", { error_name: errorNameOf(error) });
    }
  }
  subscription(token: string, change: unknown) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const owner = this.owner();
      if (!owner) throw Error("Missing owner");
      const result = await subscription(
        this.env,
        owner,
        { db: this.db, kv: this.ctx.storage.kv },
        token,
        change,
      );
      await this.#schedule();
      return result;
    });
  }
  onboard(input: Admission) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const result = await admit(
        this.env,
        { db: this.db, kv: this.ctx.storage.kv },
        this.ctx.id,
        input,
      );
      if (result) await this.#schedule();
      return result;
    });
  }
  async deviceChallenge(create: boolean) {
    const owner = this.owner();
    if (!owner || !this.env.HOSTED_APP_ORIGIN) throw Error("Unavailable");
    return JSON.stringify(
      await challenge(
        this.ctx.storage.kv,
        this.env.HOSTED_APP_ORIGIN,
        owner,
        create,
        getUser(this.db)?.display_name,
      ),
    );
  }
  changeDevice(
    token: string,
    action: "enable" | "disable",
    expected: string,
    response: unknown,
  ) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const session = findSessionByTokenHash(this.db, await sessionHash(token));
      if (
        !this.owner() ||
        !this.env.HOSTED_APP_ORIGIN ||
        !session ||
        session.expires_at <= systemClock.now()
      )
        throw Error("Unavailable");
      const kv = this.ctx.storage.kv;
      const backup = await prove(
        kv,
        this.env.HOSTED_APP_ORIGIN,
        expected,
        response,
        action,
      );
      return {
        backup,
        trust: device(kv) ? await remember(kv, session.id) : null,
      };
    });
  }

  // Inspecting a saved login must not extend its lifetime.
  async browserIdentity(token: string) {
    const owner = this.owner();
    const kv = this.ctx.storage.kv;
    const hash = await sessionHash(token);
    const session = findSessionByTokenHash(this.db, hash);
    if (!owner || !session || session.expires_at <= systemClock.now())
      return null;
    const contact = kv.get<Uint8Array>("contact");
    const email = contact
      ? await decryptSecret(
          await importSecretKey(await personalKey(kv, this.env, owner)),
          contact,
          "contact:" + owner,
        )
      : "";
    const current = findSessionByTokenHash(this.db, hash);
    if (!current || current.expires_at <= systemClock.now()) return null;
    const user = getUser(this.db);
    return {
      name:
        user?.display_name ||
        email.split("@")[0] ||
        user?.github_login ||
        "1LetterBox",
      email,
      provider: kv.get<string>("provider") ?? "",
    };
  }

  async setBrowserDelivery(token: string, active: boolean) {
    const hash = await sessionHash(token);
    return this.db.transaction(() => {
      const session = findSessionByTokenHash(this.db, hash);
      if (!this.owner() || !session || session.expires_at <= systemClock.now())
        return false;
      if (active)
        this.db.run(
          "DELETE FROM paused_browsers WHERE session_id=?",
          session.id,
        );
      else {
        // Only one tab can leave this session at a time.
        return (
          this.db.run(
            "INSERT OR IGNORE INTO paused_browsers(session_id) VALUES (?)",
            session.id,
          ) > 0
        );
      }
      return true;
    });
  }

  checkSession(sessionToken: string): Promise<boolean> {
    return checkSessionInStore(
      { db: this.db, clock: systemClock },
      sessionToken,
    );
  }

  async #canReadMail() {
    if (edition(this.env) === "self-hosted") return true;
    const id = this.owner();
    return (
      !!id &&
      ensureRetention(
        this.db,
        personalFiles(this.env.FILES, id),
        systemClock.now(),
      )
    );
  }

  async findAttachmentForSession(input: {
    session_token: string;
    attachment_id: string;
  }): Promise<AttachmentLookupOutcome> {
    if (!(await this.#canReadMail())) return { kind: "not_found" };
    return findAttachmentForSessionInStore(
      { db: this.owner() ? await this.#mailDb() : this.db, clock: systemClock },
      input,
    );
  }

  async findMailRawKeyForHtml(input: {
    mail_id: string;
  }): Promise<MailHtmlLookupOutcome> {
    if (!(await this.#canReadMail())) return { kind: "not_found" };
    return findMailRawKeyForHtmlInStore(
      { db: this.owner() ? await this.#mailDb() : this.db },
      input,
    );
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

  async connectAgent(input: ConnectInput): Promise<ConnectOutcome> {
    if (edition(this.env) === "self-hosted")
      return connectAgentInStore(
        { db: this.db, clock: systemClock, edition: "self-hosted" },
        input,
      );
    const owner = this.owner();
    if (!owner) return { kind: "unauthorized" };
    const limits = await accountLimits(
      this.env,
      { edition: "hosted", user_id: owner },
      systemClock.now(),
    );
    if (limits?.edition !== "hosted") return { kind: "unauthorized" };
    return this.ctx.blockConcurrencyWhile(async (): Promise<ConnectOutcome> => {
      const previous = findCredentialByConsentHash(this.db, input.consent_hash);
      const result = await connectAgentInStore(
        {
          db: this.db,
          clock: systemClock,
          edition: "hosted",
          maximum: limits.limits.agents,
        },
        input,
      );
      if (result.kind === "ok") {
        try {
          // Re-publish exact retries so an uncertain directory write can recover.
          await registerAccessRoute(
            this.env,
            { db: this.db, kv: this.ctx.storage.kv },
            owner,
            { kind: "oauth", target: result.credential_id },
            result.credential_id,
          );
        } catch {
          if (!previous) {
            this.db.transaction(() => {
              discardOauthCredential(
                this.db,
                result.credential_id,
                input.consent_hash,
              );
              if (input.agent.kind === "new")
                revokeKeyAgent(this.db, result.agent_id, systemClock.now());
            });
            await this.#afterOperation(true);
          }
          return { kind: "unavailable" };
        }
        await this.#schedule();
      }
      return result;
    });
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
    if (this.owner() && planPaused(this.db, input.address_id))
      return Promise.resolve({ kind: "not_found" });
    return sendingTargetInStore({ db: this.db, clock: systemClock }, input);
  }

  async connectHostedSending(input: {
    session_token: string;
    address_id: AddressId;
    account: string;
    token: string;
  }): Promise<ConnectSendingOutcome> {
    const owner = this.owner();
    if (!owner) return { kind: "unauthorized" };
    const key = await personalKey(this.ctx.storage.kv, this.env, owner);
    const sealed = await encryptSecret(
      await importSecretKey(key),
      input.token,
      SEND_SECRET_CONTEXT + ":" + input.address_id,
    );
    if (planPaused(this.db, input.address_id)) return { kind: "not_found" };
    return connectSendingInStore(
      { db: this.db, clock: systemClock },
      {
        session_token: input.session_token,
        address_id: input.address_id,
        account: input.account,
        secret: new Uint8Array(sealed).buffer,
      },
    );
  }

  connectSending(input: {
    session_token: string;
    address_id: AddressId;
    account: string;
    secret: ArrayBuffer;
  }): Promise<ConnectSendingOutcome> {
    if (edition(this.env) === "hosted")
      return Promise.resolve({ kind: "unauthorized" });
    return connectSendingInStore({ db: this.db, clock: systemClock }, input);
  }

  decideRecipient(to: string): RecipientDecision {
    const decision = decideRecipientInStore(
      { db: this.db, clock: systemClock },
      to,
    );
    if (
      edition(this.env) === "hosted" &&
      decision.kind === "accept" &&
      planPaused(this.db, decision.address_id)
    )
      return { kind: "refuse" };
    if (
      edition(this.env) === "hosted" &&
      decision.kind === "accept" &&
      decision.connection
    )
      decision.connection.version = forwardingVersion(
        this.db,
        decision.connection.id,
      );
    return decision;
  }

  saveConfirmCode(
    connectionId: MailConnectionId,
    sealed: ArrayBuffer,
    version?: number,
  ) {
    if (
      edition(this.env) === "hosted" &&
      forwardingVersion(this.db, connectionId) !== version
    )
      return false;
    saveConfirmCodeInStore({ db: this.db }, connectionId, sealed);
    return true;
  }

  /** Forwarded mail with a valid ARC chain came through this connection. */
  markConnectionReceived(
    connectionId: MailConnectionId,
    at: number,
    mailId: MailId,
    lease?: string,
  ): void {
    if (
      edition(this.env) === "hosted" &&
      !this.#holdsStage(mailId, "verify", lease)
    )
      return;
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
  wakeAddress(addressId: AddressId, mailId: MailId, lease?: string): void {
    if (
      edition(this.env) === "hosted" &&
      !this.#holdsStage(mailId, "notify", lease)
    )
      return;
    this.#waiters.wake(`address:${addressId}`);
  }

  #schedule() {
    const now = systemClock.now(),
      kv = this.ctx.storage.kv;
    if (!kv.get("daily")) kv.put("daily", now - (now % 86400000) + 86400000);
    return schedule(this.ctx.storage, this.db, now);
  }

  /** Neither the wrapping key nor the personal data key crosses the queue. */
  async sealIncoming(
    value: string,
    kind:
      | { mail: MailId; address: AddressId; kind: "link" | "code" }
      | "confirmation",
  ) {
    const owner = this.owner();
    if (!owner) throw new Error("Missing owner");
    const key = await personalKey(this.ctx.storage.kv, this.env, owner);
    return encryptSecret(
      await importSecretKey(key),
      value,
      kind === "confirmation"
        ? CONFIRM_CODE_CONTEXT
        : codeContext(kind.mail, kind.address, kind.kind),
    );
  }

  async registerReceipt(job: MailJob, version?: number) {
    if (!this.owner()) throw new Error("Missing owner");
    // Reading the incoming stream may have outlasted this forwarding setup.
    if (receiptRecipient(this.db, job, version) === null) return false;
    saveReceipt(this.ctx.storage.kv, job, systemClock.now(), version);
    await this.#schedule();
    return true;
  }

  /** Only one delivery can own this stage. A crashed lease expires on the alarm. */
  async claimStage(msg: HostedJob, lease: string) {
    if (this.owner() !== msg.user_id) return null;
    const kv = this.ctx.storage.kv;
    const pending = currentJob(this.db, kv, msg);
    if (
      !pending ||
      pending.receipt.lease ||
      (await recipientOwner(this.env, pending.recipient)) !== msg.user_id
    )
      return null;
    // The directory lookup yielded. Recheck the local lease and recipient atomically.
    const current = currentJob(this.db, kv, msg);
    if (
      !current ||
      current.receipt.attempts > PIPELINE_RETRIES ||
      receiptDeadline(current.receipt.job) <= systemClock.now() ||
      current.recipient !== pending.recipient ||
      current.receipt.lease
    )
      return null;
    const { receipt } = current;
    // Only a claimed stage consumes an execution. A queued message may never run.
    kv.put<Receipt>("job:" + msg.receipt_id, {
      ...receipt,
      lease,
      attempts: receipt.attempts + 1,
      retry_at: systemClock.now() + RETRY_MS,
    });
    return receipt.job;
  }

  async releaseStage(msg: HostedJob, lease: string) {
    const kv = this.ctx.storage.kv;
    const receipt = currentJob(this.db, kv, msg)?.receipt;
    if (receipt?.lease === lease) {
      delete receipt.lease;
      if (receipt.attempts > PIPELINE_RETRIES)
        receipt.retry_at = systemClock.now();
      kv.put("job:" + msg.receipt_id, receipt);
      if (receipt.attempts > PIPELINE_RETRIES) await this.#schedule();
    } else if (
      msg.stage === "store" &&
      this.owner() === msg.user_id &&
      kv.get<Receipt>("job:" + msg.receipt_id)?.job.stage !== "store"
    ) {
      // The intake expired while attachments were still being written.
      queueSweep(kv, msg.receipt_id, systemClock.now());
      await this.#schedule();
    }
  }

  async finishStage(msg: HostedJob, lease: string, next: MailJob | null) {
    const kv = this.ctx.storage.kv;
    const current = currentJob(this.db, kv, msg);
    if (current?.receipt.lease !== lease) return false;
    const now = systemClock.now();
    // R2 may hold attachments from earlier, uncommitted attempts.
    if (msg.stage === "store" && current.receipt.attempts > 1)
      queueSweep(kv, msg.receipt_id, now);
    if (next) saveReceipt(kv, next, now, current.receipt.forwarding_version);
    else kv.delete("job:" + msg.receipt_id);
    await this.#schedule();
    return true;
  }

  async #flushAddresses(owner: UserId, candidate?: string) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const kv = this.ctx.storage.kv;
      kv.put("recipient-retry", true);
      const released = await releaseCandidates(
        this.db,
        this.env,
        owner,
        candidate,
      ).catch(() => false);
      const published = await publishAddresses(this.db, this.env, owner).then(
        () => true,
        () => false,
      );
      if (published && released) kv.delete("recipient-retry");
      else await scheduleRecovery(this.ctx.storage, systemClock.now());
      // A cleanup outage must not replace a limit or other operation result.
      return published;
    });
  }

  override async alarm() {
    try {
      const owner = this.owner();
      if (!owner) return;
      const status = await accountStatus(this.env, owner);
      if (status !== "active" && status !== "suspended") return;
      const suspended = status === "suspended";
      await hostedExpiry(this.env, owner, this.ctx.storage.kv, {
        db: this.db,
        clock: systemClock,
        waiter: this.#waiters,
        suspended,
        ...(suspended
          ? {}
          : {
              notifier: this.#notifier(
                await personalKey(this.ctx.storage.kv, this.env, owner),
              ),
            }),
        files: personalFiles(this.env.FILES, owner),
      });
      if (
        suspended &&
        (this.ctx.storage.kv.get<number>("expiry-notice") ?? Infinity) <=
          systemClock.now()
      )
        this.ctx.storage.kv.put("expiry-notice", systemClock.now() + 3600000);
      if (!suspended)
        await notifyExpiry(
          this.env,
          owner,
          { db: this.db, kv: this.ctx.storage.kv },
          systemClock.now(),
        );
      if (this.ctx.storage.kv.get("recipient-retry")) {
        installAddressOutbox(this.db);
        await this.#flushAddresses(owner);
      }
      await this.#schedule();
    } catch (error) {
      logEvent("scheduled_failed", { error_name: errorNameOf(error) });
      // A downstream outage can outlast the platform's finite automatic retries.
      await scheduleRecovery(this.ctx.storage, systemClock.now());
    }
  }

  /** The scheduled jobs. Calls they end are woken here. */
  runScheduledJobs(jobs: ScheduledJobs): Promise<void> {
    if (edition(this.env) === "hosted")
      throw new Error("Use the personal alarm");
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

  #notifier(key = this.env.ENCRYPTION_KEY, db = this.db): Notifier {
    const hosted = edition(this.env) === "hosted";
    const notifier = createNotifier({
      db,
      hosted,
      clock: systemClock,
      encryption_key: key,
      vapid: vapidKeysOf(this.env),
      fetch: (input, init) =>
        fetch(
          input,
          edition(this.env) === "hosted"
            ? { ...init, redirect: "manual" }
            : init,
        ),
    });
    if (!hosted) return notifier;
    return {
      ...notifier,
      send: (notices) => {
        const sent = notifier.send(notices);
        this.ctx.waitUntil(sent);
        return sent;
      },
    };
  }

  // Verification, file writes and wakeups can all finish after a reconnect.
  #holdsStage(
    mailId: MailId,
    stage: HostedJob["stage"],
    lease: string | undefined,
  ) {
    const owner = this.owner();
    if (!owner || !lease) return false;
    const receipt = currentJob(this.db, this.ctx.storage.kv, {
      user_id: owner,
      receipt_id: mailId,
      stage,
    })?.receipt;
    return (
      receipt?.lease === lease &&
      receiptDeadline(receipt.job) > systemClock.now()
    );
  }

  async storeReceivedMail(record: MailRecord, lease?: string) {
    let savePrivate;
    let db = this.db;

    if (edition(this.env) === "hosted") {
      const owner = this.owner();
      if (!owner || !this.#holdsStage(record.job.mail_id, "store", lease))
        throw new Error("Expired receipt");
      const keys = await mailKeys(this.ctx.storage.kv, this.env, owner);
      const view = new MailView(keys);
      db = new Db(this.ctx.storage, view);
      await view.outgoing.replies(
        db,
        record.from,
        record.job.received_at - REPLY_WINDOW_MS,
      );
      const save = await sealMail(
        keys,
        record.job.mail_id,
        record.job.address_id,
        { from_address: record.from, subject: record.subject },
        {
          agent_text: record.agent_text,
          message_id: record.message_id,
          in_reply_to: record.in_reply_to,
          references: record.references.length
            ? JSON.stringify(record.references)
            : null,
        },
        record.attachments,
      );
      savePrivate = {
        save,
        senderTag: await keys.senderTag("kind", record.from.toLowerCase()),
      };
      if (!this.#holdsStage(record.job.mail_id, "store", lease))
        throw new Error("Expired receipt");
      const now = systemClock.now();
      if (!this.ctx.storage.kv.get("hourly"))
        this.ctx.storage.kv.put("hourly", now - (now % 3600000) + 3600000);
    }
    storeReceivedMailInStore({ db, clock: systemClock }, record, savePrivate);
  }
}

/** Whether received files go to agents as links (ATTACHMENT_DELIVERY=url). */
function deliversFilesAsLinks(env: Env): boolean {
  const delivery: string = env.ATTACHMENT_DELIVERY;
  return delivery === "url";
}
