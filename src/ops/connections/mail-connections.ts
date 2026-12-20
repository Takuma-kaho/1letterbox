import { planHold, releasePause } from "../../store/plan-pauses";
// Personal mail connections from the screen: list them, connect a personal
// mailbox by forwarding, give it a new forward address, and disconnect it.
// Connecting gives an unguessable forward address on the address domain. The
// mail service sends a confirmation code there first, then the mail itself.
// When a personal address is connected for the first time, every agent that
// is not revoked may read its mail. Reconnecting does not add those rules
// again, so a rule the user removed does not come back.
// See docs/04_design/02_internal/04_screen_detail.md「3-8. S06 メールの接続（S07 設定の「メール連携」タブ）」,
// docs/04_design/01_external/04_crud.md「2-3. 権限と設定」 and
// docs/04_design/01_external/08_setup_operation.md「2-3. 普段使いのメールのつなぎ方」
import { FORWARD_ADDRESS_LOCAL_PART_LENGTH } from "../../shared/config";
import { decryptSecret, importSecretKey } from "../../shared/crypto";
import {
  AddressId,
  AuditLogId,
  MailConnectionId,
  newId,
  randomPart,
  type AddressId as AddressIdType,
  type MailConnectionId as MailConnectionIdType,
} from "../../shared/ids";
import {
  SCREEN_API,
  type ParsedScreenInput,
  type ScreenMailConnection,
  type ScreenOutput,
} from "../../shared/screen-api";
import { toIso } from "../../shared/time";
import {
  findAddress,
  findAddressByAddress,
  insertAddress,
} from "../../store/addresses";
import { insertAuditLog } from "../../store/audit-logs";
import type { Db } from "../../store/db";
import {
  disconnectMailConnection,
  disconnectSending as disconnectSendingRow,
  findMailConnectionByAddress,
  findMailConnectionByForwardAddress,
  insertMailConnection,
  listConnectionAgents,
  listMailConnections as listConnectionRows,
  restartMailConnection,
  type MailConnectionRow,
} from "../../store/mail-connections";
import { deletePersonalSendersByAddress } from "../../store/personal-senders";
import { deletePersonalSendRulesByAddress } from "../../store/send-rules";
import { grantNewPersonalAddress } from "../agents/connected-view-rules";
import { isGmailConfirmLink } from "./gmail-confirmation";
import type {
  OperationConfig,
  OperationContext,
  OperationDefinition,
} from "../core/operation";

/** The context the confirmation code is encrypted with. */
export const CONFIRM_CODE_CONTEXT = "mail_connections.confirm_code";

/**
 * Forward address candidates made before the transaction. A random address
 * is almost never taken, so a few are enough. If all are taken, the call fails.
 */
const CANDIDATES = 3;

type ForwardOutput = ScreenOutput<"connect_mail">;
type ForwardCandidates = { domain: string; candidates: string[] };

async function makeForwardCandidates(
  config: OperationConfig,
): Promise<ForwardCandidates> {
  // Without the setting, there is no address to give. This is a setup mistake.
  if (config.address_domain === "")
    throw new Error("The address domain is not set.");
  const domain = config.address_domain.toLowerCase();
  const candidates = Array.from(
    { length: CANDIDATES },
    () => `${randomPart(FORWARD_ADDRESS_LOCAL_PART_LENGTH)}@${domain}`,
  );
  if (!config.claim_address) return { domain, candidates };
  for (const address of candidates)
    if (await config.claim_address(address))
      return { domain, candidates: [address] };
  throw Error("Forward address unavailable");
}

function pickForwardAddress(db: Db, { candidates }: ForwardCandidates): string {
  const free = candidates.find(
    (c) =>
      findMailConnectionByForwardAddress(db, c) === null &&
      findAddressByAddress(db, c) === null,
  );
  if (free === undefined)
    throw new Error("Every forward address candidate was taken.");
  return free;
}

/** The connection of a personal address that is not deleted. */
function findPersonalConnection(
  db: Db,
  addressId: AddressIdType,
): MailConnectionRow | null {
  const address = findAddress(db, addressId);
  if (
    address === null ||
    address.kind !== "personal" ||
    address.status === "deleted"
  )
    return null;
  return findMailConnectionByAddress(db, addressId);
}

function recordConnectionChange(
  ctx: OperationContext,
  connectionId: MailConnectionIdType,
  result: string,
): void {
  insertAuditLog(ctx.db, {
    id: newId(AuditLogId),
    at: ctx.now,
    actor: "user",
    agent_id: null,
    action: "setting_changed",
    operation: null,
    result,
    target_id: connectionId,
  });
}

function forwardResult(row: MailConnectionRow): {
  status: "ok";
  data: ForwardOutput;
  message_id: "I10";
} {
  return {
    status: "ok",
    data: {
      connection_id: row.id,
      address_id: row.address_id,
      forward_address: row.forward_address,
      status: row.status,
    },
    message_id: "I10",
  };
}

type ListedConnection = Omit<ScreenMailConnection, "confirm_code"> & {
  confirm_code: string | null;
  /** The encrypted code or link, replaced after the transaction. */
  sealed_code?: number[];
};
type ListOutput = { connections: ListedConnection[]; limit?: number | null };

export const listMailConnections: OperationDefinition<
  ParsedScreenInput<"list_mail_connections">,
  ListOutput,
  CryptoKey
> = {
  name: "list_mail_connections",
  actors: ["user"],
  input: SCREEN_API.list_mail_connections.input,
  writes: false,
  tier: () => 3,
  inScope: () => true,
  // The key is read before the transaction, so a broken key fails the call.
  prepare: (config) => importSecretKey(config.encryption_key),
  run(ctx) {
    const agents = listConnectionAgents(ctx.db);
    const connections = listConnectionRows(ctx.db).map(
      (row): ListedConnection => {
        const listed: ListedConnection = {
          agent_names: agents.get(row.address_id) ?? [],
          connection_id: row.id,
          ...planHold(ctx, row.address_id),
          address_id: row.address_id,
          address: row.address,
          mail_service: row.mail_service,
          forward_address: row.forward_address,
          status: row.status,
          confirm_code: null,
          confirm_link: null,
          last_received_at:
            row.last_received_at === null ? null : toIso(row.last_received_at),
          send_status: row.send_status,
          send_account: row.send_account,
          created_at: toIso(row.created_at),
        };
        // The code or link is only of use while the mail service waits for it.
        if (row.status === "waiting_confirm" && row.confirm_code !== null)
          listed.sealed_code = Array.from(new Uint8Array(row.confirm_code));
        return listed;
      },
    );
    return {
      status: "ok",
      data: {
        connections,
        ...(ctx.limits.edition === "hosted"
          ? { limit: ctx.limits.limits.personal_connections }
          : {}),
      },
      message_id: "I05",
    };
  },
  async finish(_config, result, key) {
    const data = result.data;
    if (data === undefined) return result;
    const connections = await Promise.all(
      data.connections.map(async ({ sealed_code, ...rest }) => {
        if (sealed_code === undefined) return rest;
        const kept = await decryptSecret(
          key,
          new Uint8Array(sealed_code),
          CONFIRM_CODE_CONTEXT,
        );
        // Gmail's confirm link is kept where the code goes (I15 or I11).
        return isGmailConfirmLink(kept)
          ? { ...rest, confirm_link: kept }
          : { ...rest, confirm_code: kept };
      }),
    );
    return { ...result, data: { ...data, connections } };
  },
};

export const connectMail: OperationDefinition<
  ParsedScreenInput<"connect_mail">,
  ForwardOutput,
  ForwardCandidates
> = {
  name: "connect_mail",
  actors: ["user"],
  input: SCREEN_API.connect_mail.input,
  writes: true,
  tier: () => 3,
  inScope: () => true,
  prepare: makeForwardCandidates,
  run(ctx, input, candidates) {
    const domain = input.address.slice(input.address.lastIndexOf("@") + 1);
    // Mail on the address domain comes here directly. It cannot be forwarded
    // to itself.
    if (domain === candidates.domain)
      return {
        status: "invalid_input",
        message_id: "A08",
        message_params: { field: "address" },
      };

    const limit =
      ctx.limits.edition === "hosted"
        ? ctx.limits.limits.personal_connections
        : null;
    const full =
      limit !== null &&
      listConnectionRows(ctx.db).filter((c) => c.status !== "disconnected")
        .length >= limit;
    const existing = findAddressByAddress(ctx.db, input.address);
    if (existing !== null) {
      if (existing.kind !== "personal" || existing.status === "deleted")
        return {
          status: "invalid_input",
          message_id: "A08",
          message_params: { field: "address" },
        };
      const connection = findMailConnectionByAddress(ctx.db, existing.id);
      if (connection === null)
        throw new Error("A personal address has no connection.");
      // Connecting again while it waits or works changes nothing, so a
      // second click shows the same forward address.
      if (connection.status !== "disconnected")
        return forwardResult(connection);
      if (full) return { status: "address_limit", message_id: "E12" };
      // A forward address from before may have leaked, so reconnecting gives
      // a new one. The view rules are not added again.
      const forward = pickForwardAddress(ctx.db, candidates);
      if (planHold(ctx, existing.id).plan_hold)
        releasePause(ctx.db, existing.id);
      restartMailConnection(ctx.db, connection.id, forward);
      recordConnectionChange(ctx, connection.id, "mail_reconnected");
      return forwardResult({
        ...connection,
        forward_address: forward,
        status: "waiting_confirm",
        confirm_code: null,
      });
    }

    const forward = pickForwardAddress(ctx.db, candidates);
    if (full) return { status: "address_limit", message_id: "E12" };
    const addressId = newId(AddressId);
    const connectionId = newId(MailConnectionId);
    insertAddress(ctx.db, {
      id: addressId,
      address: input.address,
      kind: "personal",
      status: "active",
      paused_at: null,
      paused_by: null,
      deleted_at: null,
      // Set below: the connection points back at the address.
      mail_connection_id: null,
      created_at: ctx.now,
    });
    const row: MailConnectionRow = {
      id: connectionId,
      address_id: addressId,
      mail_service: input.mail_service,
      forward_address: forward,
      confirm_code: null,
      status: "waiting_confirm",
      last_received_at: null,
      send_method: null,
      send_secret: null,
      send_account: null,
      send_status: "not_connected",
      created_at: ctx.now,
    };
    insertMailConnection(ctx.db, row);
    ctx.db.run(
      "UPDATE addresses SET mail_connection_id = ? WHERE id = ?",
      connectionId,
      addressId,
    );
    // Hosted accounts grant access per agent, independently of forwarding.
    if (ctx.limits.edition === "self-hosted")
      grantNewPersonalAddress(ctx.db, addressId, connectionId, ctx.now);
    recordConnectionChange(ctx, connectionId, "mail_connected");
    return forwardResult(row);
  },
  storedResult: (result) => result,
};

export const regenerateForwardAddress: OperationDefinition<
  ParsedScreenInput<"regenerate_forward_address">,
  ForwardOutput,
  ForwardCandidates
> = {
  name: "regenerate_forward_address",
  actors: ["user"],
  input: SCREEN_API.regenerate_forward_address.input,
  writes: true,
  tier: () => 3,
  inScope: (ctx, input) => {
    const connection = findPersonalConnection(ctx.db, input.address_id);
    return (
      connection !== null &&
      connection.status !== "disconnected" &&
      !planHold(ctx, input.address_id).plan_hold
    );
  },
  prepare: makeForwardCandidates,
  run(ctx, input, candidates) {
    const connection = findPersonalConnection(ctx.db, input.address_id);
    if (connection === null || connection.status === "disconnected")
      return { status: "not_found", message_id: "A07" };
    // The mail service confirms a new forward address again, so the
    // connection waits for the code. Mail to the old address is refused.
    const forward = pickForwardAddress(ctx.db, candidates);
    restartMailConnection(ctx.db, connection.id, forward);
    recordConnectionChange(ctx, connection.id, "forward_address_regenerated");
    return forwardResult({
      ...connection,
      forward_address: forward,
      status: "waiting_confirm",
      confirm_code: null,
    });
  },
  storedResult: (result) => result,
};

export const disconnectMail: OperationDefinition<
  ParsedScreenInput<"disconnect_mail">,
  never
> = {
  name: "disconnect_mail",
  actors: ["agent", "user"],
  approvable: true,
  recall: true,
  input: SCREEN_API.disconnect_mail.input,
  writes: true,
  tier: () => 2,
  inScope: (ctx, input) =>
    findPersonalConnection(ctx.db, input.address_id) !== null,
  run(ctx, input) {
    const connection = findPersonalConnection(ctx.db, input.address_id);
    if (connection === null) return { status: "not_found", message_id: "A07" };
    if (connection.status === "disconnected")
      return { status: "ok", message_id: "I05" };
    // Mail to the forward address is refused from now on. The view rules
    // stay, so the agents can read the mail again when it is reconnected.
    disconnectMailConnection(ctx.db, connection.id);
    deletePersonalSendersByAddress(ctx.db, input.address_id);
    deletePersonalSendRulesByAddress(ctx.db, input.address_id);
    recordConnectionChange(ctx, connection.id, "mail_disconnected");
    return { status: "ok", message_id: "I05" };
  },
  storedResult: (result) => result,
};

export const disconnectSending: OperationDefinition<
  ParsedScreenInput<"disconnect_sending">,
  never
> = {
  name: "disconnect_sending",
  actors: ["user"],
  input: SCREEN_API.disconnect_sending.input,
  writes: true,
  tier: () => 3,
  inScope: (ctx, input) =>
    findPersonalConnection(ctx.db, input.address_id) !== null,
  run(ctx, input) {
    const connection = findPersonalConnection(ctx.db, input.address_id);
    if (connection === null) return { status: "not_found", message_id: "A07" };
    if (connection.send_status === "not_connected")
      return { status: "ok", message_id: "I05" };
    // Nobody may send from the address any more, so the permissions to send
    // from it go too, as when the connection is disconnected.
    disconnectSendingRow(ctx.db, connection.id);
    deletePersonalSendersByAddress(ctx.db, input.address_id);
    deletePersonalSendRulesByAddress(ctx.db, input.address_id);
    recordConnectionChange(ctx, connection.id, "sending_disconnected");
    return { status: "ok", message_id: "I05" };
  },
  storedResult: (result) => result,
};
