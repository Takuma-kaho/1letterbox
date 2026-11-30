// The shape every operation has, so the common request flow can run any of
// them the same way.
// See docs/04_design/02_internal/00_internal_design.md「5. リクエストの共通の流れ」
import type { z } from "zod";
import type { ToolName } from "../shared/codes";
import type { AgentId, CredentialId, SessionId } from "../shared/ids";
import type { OpResult } from "../shared/types";
import type { Db } from "../store/db";

/** The permission tier of a call. See docs/04_design/01_external/10_operation_list.md「1-2. 方針」 */
export type Tier = 1 | 2 | 3;

export type AgentActor = {
  type: "agent";
  agent_id: AgentId;
  credential_id: CredentialId;
};
export type UserActor = { type: "user"; session_id: SessionId };

export type OperationContext = {
  db: Db;
  actor: AgentActor | UserActor;
  /** The time of the call, from the clock. */
  now: number;
};

/** What is kept for a request_key: the status, the message, and IDs and states only. */
export type StoredResult = Pick<
  OpResult<unknown>,
  "status" | "data" | "message_id"
>;

/** Settings from the setup that some operations need. */
export type OperationConfig = {
  /** The domain of dedicated addresses, as `agent.example.com`. */
  address_domain: string;
};

export type OperationDefinition<I, O, P = undefined> = {
  name: ToolName;
  /** Who may call it. Others get not_available. */
  actors: readonly ("agent" | "user")[];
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
   * Work that must wait, such as hashing, done before the transaction. It
   * reads nothing from the tables, because the tables may change before the
   * transaction starts. Its result is passed to run.
   */
  prepare?(config: OperationConfig): Promise<P>;
  /** Do the work. Runs inside a transaction, so it cannot wait. */
  run(ctx: OperationContext, input: I, prepared: P): OpResult<O>;
} & (
  | { writes: false }
  | {
      writes: true;
      /** The part of the result to keep for a repeated request_key. Never codes or content. */
      storedResult(result: OpResult<O>): StoredResult;
    }
);
