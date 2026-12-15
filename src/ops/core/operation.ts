// The shape every operation has, so the common request flow can run any of
// them the same way.
// See docs/04_design/02_internal/00_internal_design.md「5. リクエストの共通の流れ」
import type { AccountLimits } from "../../shared/limits";
import type { FileStore } from "../../store/personal-files";
import type { AttachmentId } from "../../shared/ids";
import type { GitHubUpdater } from "../../external/github-update";
import type { z } from "zod";
import type { PersonalSender } from "../../external/google";
import type { EmailSender } from "../../external/email-service";
import type { Clock } from "../../shared/clock";
import type { OperationName } from "../../shared/codes";
import type { WaitStatus } from "../../shared/codes";
import type {
  AgentId,
  CredentialId,
  SessionId,
  WaitId,
} from "../../shared/ids";
import type { Notice, Notifier } from "../../shared/notice";
import type { OpResult, WakeKey } from "../../shared/types";
import type { Db } from "../../store/db";
import type { WaitRow } from "../../store/waits";

/** The permission tier of a call. See docs/04_design/01_external/10_operation_list.md「1-2. 方針」 */
export type Tier = 1 | 2 | 3;

export type AgentActor = {
  type: "agent";
  agent_id: AgentId;
  /** Null when the operation runs on the user's approval, not on a call. */
  credential_id: CredentialId | null;
};
export type UserActor = {
  type: "user";
  session_id: SessionId;
  /** The origin the screen is served from, for links in notices. */
  origin?: string;
};

export type OperationContext = {
  sendingPaused?: boolean;
  limits: AccountLimits;
  db: Db;
  actor: AgentActor | UserActor;
  /** The time of the call, from the clock. */
  now: number;
  /**
   * Wake the calls waiting for a key. The wake happens after the transaction
   * is kept, so a woken call always reads what this call wrote.
   */
  wake(key: WakeKey): void;
  /** Send a notice after the transaction is kept. Nothing is sent if it is undone. */
  notify(notice: Notice): void;
};

/**
 * What is kept for a request_key or a finished wait: the status, the message,
 * the request_id while waiting, and IDs and states only.
 */
export type StoredResult = Pick<
  OpResult<unknown>,
  "status" | "data" | "message_id" | "request_id"
>;

/**
 * A call that has to wait, for a code to arrive or for the user's decision.
 * The common flow waits outside the transaction, then calls `resume` again.
 * See docs/04_design/01_external/06_data_exchange.md「3-6. 待つときの流れ」
 */
export type Waiting = {
  waiting: {
    wait_id: WaitId;
    status: "waiting_arrival" | "waiting_approval";
    /** What may change the outcome. The call is woken when one happens. */
    wake_on: readonly WakeKey[];
    /** When the wait ends even with no wake: the 5 or 10 minute limit. */
    until: number;
    /**
     * The waiting status the agent was already given for this wait, on a
     * call again with request_id. If it is still the same at the end, the
     * short next_step (A14) is enough.
     */
    returned_before?: Extract<
      WaitStatus,
      "waiting_arrival" | "waiting_approval"
    >;
  };
};

/** What one step of an operation decided: a result, or to wait. */
export type Step<O> = OpResult<O> | Waiting;

export function isWaiting<O>(step: Step<O>): step is Waiting {
  return "waiting" in step;
}

/** Settings from the setup that some operations need. */
export type OperationConfig = {
  sendingPaused?: boolean;
  limits?: AccountLimits;
  claim_address?: (address: string) => Promise<boolean>;
  /** The domain of dedicated addresses, as `agent.example.com`. */
  address_domain: string;
  /** The key secrets are encrypted with (base64). */
  encryption_key: string;
  /** Optional R2 file store for operations that read or write mail files. */
  files?: FileStore;
  frame_key?: string;
  issue_link?: (
    actor: AgentActor,
    attachment: AttachmentId,
    expires: number,
  ) => Promise<string>;
  /** Optional dedicated-address email sender (Cloudflare Email Service). */
  emailSender?: EmailSender;
  /** Optional personal-address sender (Gmail API), when Google is set up. */
  personalSender?: PersonalSender;
  /** Sends notices to the user's notification targets. */
  notifier?: Notifier;
  /** The app's public key for browser notices (VAPID), when it has one. */
  web_push_key?: string;
  /**
   * How received files are given to agents: in the tool result ("inline",
   * the default) or as a short-lived link ("url"). Files too large for the
   * result are always given as a link.
   */
  attachment_delivery?: "inline" | "url";
  /** GitHub, for one-click updates of a self-hosted copy. */
  github_updater?: GitHubUpdater;
};

/** Context for async work that runs outside SQLite transactions after commit. */
export type AfterCommitEnv = {
  config: OperationConfig;
  clock: Clock;
  /** Run a follow-up synchronous transaction and flush wakes after commit. */
  commit<T>(fn: (ctx: OperationContext) => T): T;
};

/** What the user adds to an approval, for operations that need it. */
export type ApproverChoice = { to_agent_id?: AgentId };

export type OperationDefinition<I, O, P = undefined> = {
  name: OperationName;
  /** Who may call it. Others get not_available. */
  actors: readonly ("agent" | "user")[];
  /**
   * Whether a tier 2 call by an agent goes to the user for approval in this
   * version. Without it, tier 2 is not_available. When approved, the user's
   * approve call runs prepare (if any), run, and afterCommit (if any).
   * See docs/04_design/01_external/10_operation_list.md「2. 操作の一覧」
   */
  approvable?: true;
  /**
   * For an operation the user completes while approving, such as choosing
   * the agent to transfer an address to: the input to run with the user's
   * choice, or null when the choice is missing or not allowed. The approval
   * stays pending when it is null.
   */
  withApproverChoice?(db: Db, input: I, choice: ApproverChoice): I | null;
  /**
   * Whether the agent may call again with only request_id, to continue a
   * wait. Operations that can wait have it.
   * See docs/04_design/01_external/06_data_exchange.md「3-8. 同じ呼び出しを2回しても安全にする」
   */
  recall?: true;
  /** The input shape. Write operations must include request_key. */
  input: z.ZodType<I>;
  /**
   * The tier for this call. Some operations depend on the input, for example
   * widening a permission is tier 2 and narrowing it is tier 1.
   */
  tier(ctx: OperationContext, input: I): Tier;
  /**
   * Whether everything the input points at is the caller's own or allowed to
   * them. If not, the call gets not_found, the same as for things that do not
   * exist.
   */
  inScope(ctx: OperationContext, input: I): boolean;
  /**
   * Work that must wait, such as hashing or R2 reads, done before the
   * transaction. Any value read from db here must be re-checked inside run()
   * because the tables may change before the transaction starts.
   */
  prepare?(
    config: OperationConfig,
    rawInput?: unknown,
    db?: Db,
    actor?: AgentActor | UserActor,
    now?: number,
  ): Promise<P>;
  /**
   * Do the work. Runs inside a transaction, so it cannot wait. It may return
   * Waiting instead of a result; then it must define resume.
   */
  run(ctx: OperationContext, input: I, prepared: P): Step<O>;
  /**
   * Look at a wait again, after a wake or when its time is up. Runs inside a
   * transaction. It must not return Waiting once the wait's limit has passed.
   */
  resume?(ctx: OperationContext, wait: WaitRow): Step<O>;
  /**
   * Check a kept result again before a repeated request_key gets it, when
   * what it gives can be taken back, such as a file the agent may no longer
   * have. Runs inside the transaction. Without it, the kept result is given.
   */
  replay?(ctx: OperationContext, input: I, first: StoredResult): Step<O>;
  /**
   * Async external work (such as R2 writes or sending mail) scheduled after
   * the first transaction commits and before waiting or returning.
   */
  afterCommit?(
    env: AfterCommitEnv,
    step: Step<O>,
    prepared: P,
  ): Promise<Step<O>>;
  /**
   * Work that must wait, done on the final result after the transaction,
   * such as decrypting a code. It gets what prepare made. Its output goes
   * only to the caller: it is never stored.
   */
  finish?(
    config: OperationConfig,
    result: OpResult<O>,
    prepared: P,
    actor?: AgentActor | UserActor,
  ): Promise<OpResult<O>>;
} & (
  | { writes: false }
  | {
      writes: true;
      /** The part of the result to keep for a repeated request_key. Never codes or content. */
      storedResult(result: OpResult<O>): StoredResult;
    }
);
