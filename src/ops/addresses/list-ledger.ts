// list_ledger: the services an agent signed up for, with the addresses it
// used, and the rows of addresses shared with it.
// See docs/04_design/01_external/06_data_exchange.md「3-1. ツールの一覧」
import { z } from "zod";
import { toIso } from "../../shared/time";
import { listLedgerForAgent } from "../../store/ledger-entries";
import type { OperationDefinition } from "../core/operation";

const Input = z.strictObject({});

type Output = {
  entries: {
    entry_id: string;
    /** Empty when the address was created without a service. */
    service: string | null;
    address_id: string;
    address: string;
    kind: string;
    role: "owner" | "shared";
    status: string;
    registered_at: string;
  }[];
};

export const listLedger: OperationDefinition<z.infer<typeof Input>, Output> = {
  name: "list_ledger",
  actors: ["agent"],
  input: Input,
  writes: false,
  tier: () => 1,
  inScope: () => true,
  run(ctx) {
    if (ctx.actor.type !== "agent")
      return { status: "not_available", message_id: "A18" };
    const entries = listLedgerForAgent(ctx.db, ctx.actor.agent_id).map(
      (row) => ({
        entry_id: row.id,
        service: row.service,
        address_id: row.address_id,
        address: row.address,
        kind: row.kind,
        role: row.is_own === 1 ? ("owner" as const) : ("shared" as const),
        status: row.status,
        registered_at: toIso(row.registered_at),
      }),
    );
    return { status: "ok", data: { entries }, message_id: "A23" };
  },
};
