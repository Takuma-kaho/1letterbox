// Close access in D1 before erasing the personal store. An interrupted sweep
// is resumed by scheduled work, including a final pass for late uploads.
import { directory } from "./directory";
import { UserId } from "../shared/ids";
import { storeName } from "./data-store";
import { systemClock } from "../shared/clock";
import { z } from "zod";
import { logEvent, errorNameOf } from "../shared/logger";

// Commit intent and suspend routing together before any external side effect.
export async function requestWithdrawal(env: Env, id: UserId) {
  const { db } = directory(env);
  const [job] = await db.batch([
    db
      .prepare(
        "INSERT INTO withdrawals SELECT user_id,0 FROM accounts WHERE user_id=? AND status='active' RETURNING user_id",
      )
      .bind(id),
    db
      .prepare(
        "UPDATE accounts SET status='suspended' WHERE user_id=? AND status='active'",
      )
      .bind(id),
  ]);
  return !!job?.results.length;
}
export async function pendingWithdrawal(env: Env, id: UserId) {
  return !!(await directory(env)
    .db.prepare(
      "SELECT user_id FROM withdrawals JOIN accounts USING(user_id) WHERE user_id=? AND status='suspended'",
    )
    .bind(id)
    .first());
}
export async function retryWithdrawals(env: Env, now = systemClock.now()) {
  const { db } = directory(env);
  const jobs = await db
    .prepare(
      "UPDATE withdrawals SET retry_at=? WHERE user_id IN (SELECT user_id FROM withdrawals WHERE retry_at<=? ORDER BY retry_at LIMIT 8) RETURNING user_id",
    )
    .bind(now + 60000, now)
    .all();
  for (const row of jobs.results) {
    const id = UserId.parse(row.user_id);
    try {
      await env.DATA_STORE.getByName(
        storeName({ edition: "hosted", user_id: id }),
      ).retryWithdrawal(id);
    } catch (error) {
      logEvent("scheduled_failed", { error_name: errorNameOf(error) });
    }
  }
}

export async function closeAccount(env: Env, id: UserId) {
  const { db } = directory(env);
  const query = (sql: string) => db.prepare(sql).bind(id);
  const [closed] = await db.batch([
    query(
      "UPDATE accounts SET status='closed',limits_json=NULL WHERE user_id=? AND status='suspended' AND user_id IN (SELECT user_id FROM withdrawals) RETURNING user_id",
    ),
    query(
      "INSERT OR IGNORE INTO erasures SELECT user_id,0 FROM accounts WHERE user_id=? AND status='closed'",
    ),
    query(
      "DELETE FROM withdrawals WHERE user_id=? AND user_id IN (SELECT user_id FROM erasures)",
    ),
    query(
      "DELETE FROM identities WHERE user_id=? AND user_id IN (SELECT user_id FROM erasures)",
    ),
    query(
      "DELETE FROM access_routes WHERE user_id=? AND user_id IN (SELECT user_id FROM erasures)",
    ),
    query(
      "INSERT OR IGNORE INTO retired_recipients SELECT lookup FROM address_routes WHERE user_id=? AND user_id IN (SELECT user_id FROM erasures)",
    ),
    query(
      "DELETE FROM address_routes WHERE user_id=? AND user_id IN (SELECT user_id FROM erasures)",
    ),
  ]);
  if (!closed?.results.length) throw Error("Inactive account");
}

export async function sweepErased(env: Env, now = systemClock.now()) {
  const { db } = directory(env);
  const jobs = await db
    .prepare(
      "SELECT user_id,retry_at FROM erasures WHERE retry_at<=? ORDER BY retry_at LIMIT 8",
    )
    .bind(now)
    .all();
  for (const row of jobs.results) {
    const { user_id: id, retry_at: at } = z
      .object({ user_id: UserId, retry_at: z.number() })
      .parse(row);
    const next = now + 60000;
    if (
      !(await db
        .prepare(
          "UPDATE erasures SET retry_at=? WHERE user_id=? AND retry_at=? RETURNING user_id",
        )
        .bind(next, id, at)
        .first())
    )
      continue;
    try {
      if (
        !(await env.DATA_STORE.getByName(
          storeName({ edition: "hosted", user_id: id }),
        ).eraseClosed(id))
      )
        continue;
      const page = await env.FILES.list({ prefix: id + "/", limit: 500 });
      if (page.objects.length)
        await env.FILES.delete(page.objects.map((o) => o.key));
      if (page.truncated) continue;
      if (!at || page.objects.length) {
        await db
          .prepare("UPDATE erasures SET retry_at=? WHERE user_id=?")
          .bind(now + 15 * 60000, id)
          .run();
        continue;
      }
      await db.batch([
        db
          .prepare(
            "INSERT OR IGNORE INTO retired_recipients SELECT lookup FROM address_routes WHERE user_id=?",
          )
          .bind(id),
        db.prepare("DELETE FROM address_routes WHERE user_id=?").bind(id),
        db.prepare("DELETE FROM access_routes WHERE user_id=?").bind(id),
        db
          .prepare("DELETE FROM accounts WHERE user_id=? AND status='closed'")
          .bind(id),
        db.prepare("DELETE FROM erasures WHERE user_id=?").bind(id),
      ]);
    } catch {
      continue;
    }
  }
}
