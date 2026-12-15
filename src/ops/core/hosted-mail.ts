import { ANOMALY_OUT_OF_RANGE_SENDS } from "../../shared/config";
import { z } from "zod";
import { OutgoingMailId } from "../../shared/ids";
// Hosted mail operations must not outlive the exact connection that started
// them. Re-open sender data on wake, then check the credential without waiting.
import type { Authenticated } from "../auth/authenticate";
import type { AgentActor, UserActor } from "./operation";
import type { ExecutorDeps } from "./run-operation";

export async function prepareHostedMail(
  deps: ExecutorDeps,
  operation: string,
  actor?: AgentActor | UserActor,
) {
  const mail = deps.db.mail;
  if (!mail) return;
  if (actor?.type === "agent") {
    const recent = deps.db.all(
      z.object({ id: OutgoingMailId }),
      "SELECT id FROM outgoing_mails WHERE agent_id=? AND created_at>=?",
      actor.agent_id,
      deps.clock.now() - ANOMALY_OUT_OF_RANGE_SENDS.window_ms,
    );
    for (const row of recent) await mail.outgoing.open(deps.db, row.id, false);
  }
  const approvals = ["list_approvals", "get_home_summary", "approve"].includes(
    operation,
  );
  if (approvals) await mail.approvals(deps.db);
  if (approvals || operation === "get_code")
    await mail.codes(deps.db, deps.clock.now());
}

export function sameConnection(
  actor: AgentActor | UserActor,
  current: Authenticated,
) {
  return actor.type === "agent"
    ? current.kind === "agent" &&
        current.agent.status === "active" &&
        actor.agent_id === current.actor.agent_id &&
        actor.credential_id === current.actor.credential_id
    : current.kind === "user" && current.actor.session_id === actor.session_id;
}
