// A send survives deletion of its mail. Count attempts handed to the provider
// independently of recipients, and never retry an ambiguous handoff.
import { z } from "zod";
import type { Db } from "./db";
import type { AccountLimits } from "../shared/limits";
import type { OutgoingMailId } from "../shared/ids";

export function installSendBudget(db: Db) {
  db.run(
    "CREATE TABLE IF NOT EXISTS send_budget (id TEXT PRIMARY KEY, month INTEGER NOT NULL)",
  );
  db.run("CREATE INDEX IF NOT EXISTS send_month ON send_budget(month)");
}

function month(now: number) {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
}

export function dedicatedUsage(db: Db, now: number) {
  return (
    db.first(
      z.object({ n: z.number() }),
      "SELECT COUNT(*) n FROM send_budget WHERE month=?",
      month(now),
    )?.n ?? 0
  );
}

type Scope = { db: Db; now: number; limits: AccountLimits };
export function atSendLimit({ db, now, limits }: Scope) {
  return (
    limits.edition === "hosted" &&
    dedicatedUsage(db, now) >= limits.limits.monthly_dedicated_sends
  );
}

// Called within the synchronous delivery transaction. Recheck after file IO.
export function claimSend(ctx: Scope, id: OutgoingMailId) {
  if (ctx.limits.edition === "self-hosted") return true;
  if (atSendLimit(ctx)) return false;
  const start = month(ctx.now);
  ctx.db.run("DELETE FROM send_budget WHERE month<?", start);
  return (
    ctx.db.run("INSERT OR IGNORE INTO send_budget VALUES (?,?)", id, start) > 0
  );
}
