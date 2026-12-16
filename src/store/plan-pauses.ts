// Pause excess resources without losing settings or lifting earlier safety holds.
import { z } from "zod";
import type { Db } from "./db";
import { listAgents, suspendAgent, resumeAgent } from "./agents";
import {
  listNonDeletedAddresses,
  pauseAddress,
  resumeAddress,
} from "./addresses";
import { listMailConnections } from "./mail-connections";
import { AgentId, AddressId } from "../shared/ids";

export function installPauses(db: Db) {
  db.run(
    "CREATE TABLE IF NOT EXISTS plan_pauses(id TEXT PRIMARY KEY, changed INTEGER NOT NULL)",
  );
  for (const table of ["agents", "addresses"])
    db.run(`CREATE TRIGGER IF NOT EXISTS block_${table}_resume BEFORE UPDATE OF status ON ${table}
 WHEN NEW.status='active' AND EXISTS(SELECT 1 FROM plan_pauses WHERE id=NEW.id)
 BEGIN SELECT RAISE(ABORT,'Plan pause'); END`);
}
export function planPaused(db: Db, id: string) {
  return !!db.first(
    z.object({ id: z.string() }),
    "SELECT id FROM plan_pauses WHERE id=?",
    id,
  );
}
type Keep = { agents: string[]; addresses: string[]; connections: string[] };
export function pauseExcess(db: Db, keep: Keep | null, now: number) {
  const agents = listAgents(db).filter((a) => a.status !== "revoked");
  const addresses = listNonDeletedAddresses(db).filter(
    (a) => a.kind === "dedicated",
  );
  const connections = listMailConnections(db).filter(
    (a) => a.status !== "disconnected",
  );
  function mark(id: string, changed: boolean) {
    db.run(
      "INSERT OR IGNORE INTO plan_pauses VALUES(?,?)",
      id,
      Number(changed),
    );
  }
  db.transaction(() => {
    for (const a of agents)
      if (!(keep?.agents ?? agents.slice(0, 2).map((x) => x.id)).includes(a.id))
        mark(a.id, suspendAgent(db, a.id, "user"));
    for (const a of addresses)
      if (
        !(keep?.addresses ?? addresses.slice(0, 5).map((x) => x.id)).includes(
          a.id,
        )
      )
        mark(a.id, pauseAddress(db, a.id, "user", now));
    for (const a of connections)
      if (
        !(
          keep?.connections ?? connections.slice(0, 1).map((x) => x.id)
        ).includes(a.id)
      )
        mark(a.address_id, pauseAddress(db, a.address_id, "user", now));
  });
}
export function releasePause(db: Db, id: string) {
  db.transaction(() => {
    const row = db.first(
      z.object({ changed: z.number() }),
      "SELECT changed FROM plan_pauses WHERE id=?",
      id,
    );
    if (!row) throw Error("Missing plan pause");
    db.run("DELETE FROM plan_pauses WHERE id=?", id);
    if (!row.changed) return;
    const agent = AgentId.safeParse(id);
    if (agent.success) resumeAgent(db, agent.data);
    else resumeAddress(db, AddressId.parse(id));
  });
}

export function planHold(
  ctx: { db: Db; limits: import("../shared/limits").AccountLimits },
  id: string,
) {
  if (ctx.limits.edition !== "hosted" || !planPaused(ctx.db, id)) return {};
  return { plan_hold: ctx.limits.limits.plan };
}
