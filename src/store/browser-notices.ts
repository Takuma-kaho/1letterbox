import { z } from "zod";
// Keep hosted push delivery tied to the signed-in browser that opted in.
// Both manual revocation and scheduled expiry remove the delivery target.
import type { Db } from "./db";
import { type SessionId, NotificationTargetId } from "../shared/ids";
export function installBrowserPauses(db: Db) {
  db.run(
    "CREATE TABLE IF NOT EXISTS paused_browsers(session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE)",
  );
  db.run(
    "CREATE TABLE IF NOT EXISTS browser_revisions(session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE, revision INTEGER NOT NULL)",
  );
}

// Fence delayed writes from a different tab, including repeated pauses.
export function browserDelivery(db: Db, session: SessionId) {
  return db.first(
    z.object({ revision: z.number(), paused: z.number() }),
    `SELECT COALESCE((SELECT revision FROM browser_revisions WHERE session_id=?),0) AS revision,
       EXISTS(SELECT 1 FROM paused_browsers WHERE session_id=?) AS paused`,
    session,
    session,
  )!;
}

export function updateBrowserDelivery(
  db: Db,
  session: SessionId,
  active: boolean,
  revision: number,
) {
  if (browserDelivery(db, session).revision !== revision) return false;
  db.run(
    "INSERT OR REPLACE INTO browser_revisions(session_id,revision) VALUES (?,?)",
    session,
    revision + 1,
  );
  if (active) db.run("DELETE FROM paused_browsers WHERE session_id=?", session);
  else
    db.run(
      "INSERT OR IGNORE INTO paused_browsers(session_id) VALUES (?)",
      session,
    );
  return true;
}

export function attachBrowser(
  db: Db,
  session: SessionId,
  target: NotificationTargetId,
  now: number,
) {
  installBrowserPauses(db);
  db.run(`CREATE TABLE IF NOT EXISTS browser_notices (
 target_id TEXT PRIMARY KEY REFERENCES notification_targets(id) ON DELETE CASCADE,
 session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE)`);
  db.run(`CREATE TRIGGER IF NOT EXISTS forget_browser BEFORE DELETE ON sessions
 BEGIN DELETE FROM notification_targets WHERE id IN
 (SELECT target_id FROM browser_notices WHERE session_id=OLD.id); END`);
  if (
    !db.run(
      "INSERT INTO browser_notices SELECT ?,id FROM sessions WHERE id=? AND expires_at>?",
      target,
      session,
      now,
    )
  )
    throw Error("Expired device");
}
export function supportedPush(url: string) {
  const { hostname, username, password, port, protocol } = new URL(url);
  return (
    protocol === "https:" &&
    !username &&
    !password &&
    !port &&
    ([
      "fcm.googleapis.com",
      "updates.push.services.mozilla.com",
      "web.push.apple.com",
    ].includes(hostname) ||
      hostname.endsWith(".push.apple.com") ||
      hostname.endsWith(".notify.windows.com"))
  );
}

/** Refuse expired sessions even if the cleanup alarm has not run yet. */
export function browserActive(
  db: Db,
  target: NotificationTargetId,
  now: number,
) {
  return (
    db.first(
      z.object({ id: NotificationTargetId }),
      "SELECT b.target_id id FROM browser_notices b JOIN sessions s ON s.id=b.session_id WHERE b.target_id=? AND s.expires_at>? AND NOT EXISTS (SELECT 1 FROM paused_browsers WHERE session_id=s.id)",
      target,
      now,
    ) !== null
  );
}
