// unregister_service: remove a reported ledger row. An agent may remove only
// rows it registered itself; the user may remove any reported row. The row
// made when the address was created (source = "issued") cannot be removed (it
// goes with the address). What the agent can read does not change.
// The confirm setting for the service goes too, if the agent no longer
// uses the service at any address, and the service itself once nothing
// points at it.
// See docs/04_design/01_external/04_crud.md「2-1. アドレスと台帳」
import { SCREEN_API, type ParsedScreenInput } from "../../shared/screen-api";
import { deleteConfirmSetting } from "../../store/confirm-settings";
import {
  agentUsesService,
  deleteLedgerEntry,
  findLedgerEntry,
} from "../../store/ledger-entries";
import { deleteServiceIfUnused } from "../../store/services";
import type { OperationDefinition } from "../core/operation";

type Input = ParsedScreenInput<"unregister_service">;

export const unregisterService: OperationDefinition<Input, never> = {
  name: "unregister_service",
  actors: ["agent", "user"],
  input: SCREEN_API.unregister_service.input,
  writes: true,
  tier: () => 1,
  // Issued rows cannot be removed. An agent may remove only its own reported
  // rows; the user may remove any agent's reported row.
  inScope(ctx, input) {
    const entry = findLedgerEntry(ctx.db, input.entry_id);
    if (entry === null || entry.source !== "reported") return false;
    return ctx.actor.type === "user" || entry.agent_id === ctx.actor.agent_id;
  },
  run(ctx, input) {
    const entry = findLedgerEntry(ctx.db, input.entry_id);
    if (entry === null) throw new Error("The entry is not in scope.");
    deleteLedgerEntry(ctx.db, entry.id);
    const serviceId = entry.service_id;
    if (serviceId !== null) {
      if (!agentUsesService(ctx.db, entry.agent_id, serviceId))
        deleteConfirmSetting(ctx.db, entry.agent_id, serviceId);
      deleteServiceIfUnused(ctx.db, serviceId);
    }
    return { status: "ok", message_id: "A23" };
  },
  storedResult: (result) => result,
};
