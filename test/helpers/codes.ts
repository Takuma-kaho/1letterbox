// An agent with an address registered for a service, and codes put at it
// as the store stage would, for tests of get_code. Made-up values only.
import type { RiskReason } from "../../src/shared/codes";
import type { Notifier } from "../../src/shared/notice";
import { z } from "zod";
import { OPERATIONS } from "../../src/ops/core/registry";
import type { OperationOutcome } from "../../src/ops/core/run-operation";
import { encryptSecret, importSecretKey } from "../../src/shared/crypto";
import { AddressId, CodeId, newId } from "../../src/shared/ids";
import { insertCode, type CodeRow } from "../../src/store/codes";
import { insertConfirmSetting } from "../../src/store/confirm-settings";
import type { Db } from "../../src/store/db";
import { insertMail } from "../../src/store/mails";
import {
  findServiceByName,
  findServiceIdByDomain,
} from "../../src/store/services";
import { approvalHarness } from "./approvals";
import { TEST_ENCRYPTION_KEY } from "./executor";
import { agentRow, mailRow } from "./rows";

/** Every operation but approve and reject, which the harness wires itself. */
export const AGENT_OPERATIONS = [...OPERATIONS.values()].filter(
  (op) => op.name !== "approve" && op.name !== "reject",
);

/**
 * An agent whose address is registered for "Example" (example.com).
 * `confirm: "none"` lets verified codes of the service go without approval.
 */
export async function codeSetup(
  db: Db,
  options: {
    confirm?: "none" | "always";
    encryptionKey?: string;
    notifier?: Notifier;
  } = {},
) {
  const t = await approvalHarness(
    db,
    AGENT_OPERATIONS,
    agentRow(),
    options.encryptionKey,
    options.notifier === undefined ? {} : { notifier: options.notifier },
  );
  const created = z
    .object({ result: z.object({ data: z.object({ address_id: AddressId }) }) })
    .parse(
      await t.agentCall("create_address", {
        service: "Example",
        request_key: "key-create",
      }),
    );
  const addressId = created.result.data.address_id;
  await t.agentCall("register_service", {
    service: "Example",
    address_id: addressId,
    sender_domains: ["example.com"],
    request_key: "key-register",
  });
  const service = findServiceByName(db, "Example");
  if (service === null) throw new Error("No service.");
  if (options.confirm !== undefined)
    insertConfirmSetting(db, {
      agent_id: t.agent.id,
      service_id: service.id,
      mode: options.confirm,
    });

  let keys = 0;
  return {
    ...t,
    addressId,
    serviceId: service.id,
    /** Call get_code with a new request_key. */
    getCode: (input: Record<string, unknown> = { service: "Example" }) =>
      t.agentCall("get_code", { request_key: `key-get-${keys++}`, ...input }),
    /** Put a code at an address, as received now unless said otherwise. */
    addCode: (
      overrides: {
        value?: string;
        from?: string;
        verified?: boolean;
        receivedAt?: number;
        addressId?: AddressId;
        kind?: CodeRow["kind"];
        risk?: RiskReason[];
        mail?: ReturnType<typeof mailRow>;
      } = {},
    ) =>
      putCode(db, {
        addressId: overrides.addressId ?? addressId,
        value: overrides.value ?? "123456",
        from: overrides.from ?? "no-reply@example.com",
        verified: overrides.verified ?? true,
        receivedAt: overrides.receivedAt ?? t.clock.now(),
        kind: overrides.kind ?? "code",
        ...(overrides.risk === undefined ? {} : { risk: overrides.risk }),
        ...(overrides.mail === undefined ? {} : { mail: overrides.mail }),
      }),
  };
}

/** Put a mail and its encrypted code, as the store stage does. */
export async function putCode(
  db: Db,
  code: {
    addressId: AddressId;
    value: string;
    from: string;
    verified: boolean;
    receivedAt: number;
    kind: CodeRow["kind"];
    risk?: RiskReason[];
    mail?: ReturnType<typeof mailRow>;
  },
): Promise<CodeRow> {
  const key = await importSecretKey(TEST_ENCRYPTION_KEY);
  const sealed = await encryptSecret(key, code.value, "codes.value");
  const mail =
    code.mail ??
    mailRow({
      address_id: code.addressId,
      from_address: code.from,
      sender_verified: code.verified,
      received_at: code.receivedAt,
      kind: "auth",
      ...(code.risk === undefined ? {} : { risk: code.risk }),
    });
  if (code.mail === undefined) insertMail(db, mail);
  const domain = code.from.slice(code.from.lastIndexOf("@") + 1);
  const row: CodeRow = {
    id: newId(CodeId),
    mail_id: mail.id,
    address_id: code.addressId,
    service_id: findServiceIdByDomain(db, domain),
    kind: code.kind,
    value: sealed.slice().buffer,
    status: "pending",
    received_at: code.receivedAt,
    expires_at: code.receivedAt + 5 * 60_000,
  };
  insertCode(db, row);
  return row;
}

/** The data of a result, or null. */
export function dataOf(outcome: OperationOutcome): unknown {
  return outcome.kind === "result" ? (outcome.result.data ?? null) : null;
}
