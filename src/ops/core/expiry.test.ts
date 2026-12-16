// The scheduled jobs: what passed its limit ends, and what passed its keep
// period is deleted, from the store and from R2. Made-up values only.
import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { withDb } from "../../../test/helpers/db";
import { fakeNotifier } from "../../../test/helpers/notifier";
import { FakeClock } from "../../../test/helpers/clock";
import { addressRow, agentRow, mailRow } from "../../../test/helpers/rows";
import {
  AGENT_INACTIVE_MS,
  AUDIT_LOG_RETENTION_MS,
  REQUEST_KEY_TTL_MS,
} from "../../shared/config";
import {
  ApprovalId,
  AttachmentId,
  AuditLogId,
  CodeId,
  LedgerEntryId,
  OutgoingAttachmentId,
  OutgoingMailId,
  SessionId,
  WaitId,
  newId,
  randomPart,
} from "../../shared/ids";
import type { Notice } from "../../shared/notice";
import type { WakeKey } from "../../shared/types";
import {
  getLatestRelease,
  getUpdateRun,
  saveUpdateKey,
  saveUpdateRun,
} from "../../store/app-state";
import { TEST_ENCRYPTION_KEY } from "../../../test/helpers/executor";
import { encryptSecret, importSecretKey } from "../../shared/crypto";
import { APP_VERSION } from "../../shared/version";
import { insertAddress } from "../../store/addresses";
import { findAgent, insertAgent } from "../../store/agents";
import { findApproval, insertApproval } from "../../store/approval-requests";
import { insertAuditLog } from "../../store/audit-logs";
import { insertCode } from "../../store/codes";
import type { Db } from "../../store/db";
import { insertAttachment, insertMail } from "../../store/mails";
import {
  findOutgoingMail,
  insertOutgoingAttachment,
  insertOutgoingMail,
} from "../../store/outgoing-mails";
import { insertRequestKey } from "../../store/request-keys";
import { insertLedgerEntry } from "../../store/ledger-entries";
import { insertSession } from "../../store/sessions";
import { findWait, insertWait } from "../../store/waits";
import {
  DELETE_BATCH_SIZE,
  cleanUpEveryDay,
  deleteMailsPastRetention,
  expireEveryMinute,
  jobsAt,
  notifyQuarantineEveryHour,
  runJobsInStore,
} from "./expiry";

const NOW = Date.UTC(2026, 11, 6, 0, 0);
const Count = z.object({ n: z.number().int() });

function count(db: Db, table: string): number {
  return db.first(Count, `SELECT COUNT(*) AS n FROM ${table}`)?.n ?? 0;
}

function setup(db: Db) {
  const agent = agentRow({ last_used_at: NOW });
  insertAgent(db, agent);
  const address = addressRow({
    address: `t${randomPart(10).toLowerCase()}@agent.example.com`,
  });
  insertAddress(db, address);
  return { agent, address };
}

function addCode(
  db: Db,
  addressId: ReturnType<typeof setup>["address"]["id"],
  expiresAt: number,
) {
  const mail = mailRow({ address_id: addressId });
  insertMail(db, mail);
  const id = newId(CodeId);
  insertCode(db, {
    id,
    mail_id: mail.id,
    address_id: addressId,
    service_id: null,
    kind: "code",
    value: new ArrayBuffer(8),
    status: "pending",
    received_at: NOW - 60_000,
    expires_at: expiresAt,
  });
  return id;
}

function addSendApproval(
  db: Db,
  s: ReturnType<typeof setup>,
  expiresAt: number,
) {
  const outgoingId = newId(OutgoingMailId);
  insertOutgoingMail(db, outgoingRow(s, outgoingId, { status: "waiting" }));
  const approvalId = newId(ApprovalId);
  insertApproval(db, {
    id: approvalId,
    agent_id: s.agent.id,
    kind: "send",
    target_id: outgoingId,
    operation: null,
    operation_input: null,
    status: "pending",
    created_at: expiresAt - 600_000,
    expires_at: expiresAt,
    decided_at: null,
  });
  const waitId = newId(WaitId);
  insertWait(db, {
    id: waitId,
    agent_id: s.agent.id,
    tool: "send_mail",
    input: {},
    status: "waiting_approval",
    approval_id: approvalId,
    result: null,
    started_at: expiresAt - 600_000,
    expires_at: expiresAt,
  });
  return { outgoingId, approvalId, waitId };
}

function addArrivalWait(
  db: Db,
  s: ReturnType<typeof setup>,
  expiresAt: number,
) {
  const id = newId(WaitId);
  insertWait(db, {
    id,
    agent_id: s.agent.id,
    tool: "get_code",
    input: { address_id: s.address.id },
    status: "waiting_arrival",
    approval_id: null,
    result: null,
    started_at: expiresAt - 300_000,
    expires_at: expiresAt,
  });
  return id;
}

function outgoingRow(
  s: ReturnType<typeof setup>,
  id: OutgoingMailId,
  overrides: Partial<Parameters<typeof insertOutgoingMail>[1]> = {},
): Parameters<typeof insertOutgoingMail>[1] {
  return {
    id,
    agent_id: s.agent.id,
    from_address_id: s.address.id,
    to: ["someone@example.net"],
    cc: [],
    recipient_count: 1,
    subject: "Made-up subject",
    body: "Made-up body.",
    message_id: `<${id}@agent.example.com>`,
    reply_to_mail_id: null,
    status: "sent",
    created_at: NOW - 1_000,
    sent_at: NOW - 1_000,
    delete_at: null,
    ...overrides,
  };
}

it("recovers abandoned sends without disturbing open approvals or resending", async () => {
  await withDb((db) => {
    const s = setup(db);
    const direct = newId(OutgoingMailId);
    insertOutgoingMail(
      db,
      outgoingRow(s, direct, { status: "waiting", created_at: NOW - 700000 }),
    );
    const interrupted = addSendApproval(db, s, NOW + 1000000);
    const open = addSendApproval(db, s, NOW + 1000000);
    db.run(
      "UPDATE approval_requests SET status='approved',decided_at=? WHERE id=?",
      NOW - 700000,
      interrupted.approvalId,
    );
    db.run("UPDATE outgoing_mails SET created_at=?", NOW - 800000);
    cleanUpEveryDay({ db, now: NOW, wake: () => {}, notify: () => {} });
    expect(findOutgoingMail(db, direct)?.status).toBe("failed");
    expect(findOutgoingMail(db, open.outgoingId)?.status).toBe("waiting");
    expect(findWait(db, interrupted.waitId)?.result).toMatchObject({
      message_id: "A35",
    });
  });
});
describe("expireEveryMinute", () => {
  it("deletes codes past their limit and keeps the others", async () => {
    const left = await withDb((db) => {
      const s = setup(db);
      addCode(db, s.address.id, NOW);
      const kept = addCode(db, s.address.id, NOW + 1);
      expireEveryMinute({ db, now: NOW, wake: () => {}, notify: () => {} });
      return {
        ids: db.all(z.object({ id: z.string() }), "SELECT id FROM codes"),
        kept,
      };
    });
    expect(left.ids).toEqual([{ id: left.kept }]);
  });

  it("expires an approval request past its limit, with its outgoing mail and wait, and wakes the call", async () => {
    const outcome = await withDb((db) => {
      const s = setup(db);
      const overdue = addSendApproval(db, s, NOW);
      const open = addSendApproval(db, s, NOW + 1);
      const wakes: WakeKey[] = [];
      expireEveryMinute({
        db,
        now: NOW,
        wake: (key) => wakes.push(key),
        notify: () => {},
      });
      return {
        overdue: {
          approval: findApproval(db, overdue.approvalId)?.status,
          outgoing: findOutgoingMail(db, overdue.outgoingId)?.status,
          wait: findWait(db, overdue.waitId),
        },
        open: {
          approval: findApproval(db, open.approvalId)?.status,
          outgoing: findOutgoingMail(db, open.outgoingId)?.status,
          wait: findWait(db, open.waitId)?.status,
        },
        wakes,
        waitId: overdue.waitId,
      };
    });
    expect(outcome.overdue.approval).toBe("expired");
    expect(outcome.overdue.outgoing).toBe("expired");
    expect(outcome.overdue.wait?.status).toBe("expired");
    expect(outcome.overdue.wait?.result).toEqual({
      status: "expired",
      message_id: "A05",
    });
    expect(outcome.open).toEqual({
      approval: "pending",
      outgoing: "waiting",
      wait: "waiting_approval",
    });
    expect(outcome.wakes).toEqual([`wait:${outcome.waitId}`]);
  });

  it("ends a wait for a code that did not arrive in time, and wakes the call", async () => {
    const outcome = await withDb((db) => {
      const s = setup(db);
      const overdue = addArrivalWait(db, s, NOW);
      const open = addArrivalWait(db, s, NOW + 1);
      const wakes: WakeKey[] = [];
      expireEveryMinute({
        db,
        now: NOW,
        wake: (key) => wakes.push(key),
        notify: () => {},
      });
      return {
        overdue: findWait(db, overdue),
        open: findWait(db, open)?.status,
        wakes,
        overdueId: overdue,
      };
    });
    expect(outcome.overdue?.status).toBe("not_arrived");
    expect(outcome.overdue?.result).toEqual({
      status: "not_arrived",
      message_id: "A03",
    });
    expect(outcome.open).toBe("waiting_arrival");
    expect(outcome.wakes).toEqual([`wait:${outcome.overdueId}`]);
  });
});

describe("cleanUpEveryDay", () => {
  it("deletes logs past the keep period, ended logins, and old request_key results", async () => {
    const left = await withDb((db) => {
      const s = setup(db);
      for (const at of [
        NOW - AUDIT_LOG_RETENTION_MS - 1,
        NOW - AUDIT_LOG_RETENTION_MS,
      ])
        insertAuditLog(db, {
          id: newId(AuditLogId),
          at,
          actor: "user",
          agent_id: null,
          action: "login_succeeded",
          operation: null,
          result: "ok",
          target_id: null,
        });
      for (const expiresAt of [NOW, NOW + 1])
        insertSession(db, {
          id: newId(SessionId),
          token_hash: `hash-${randomPart(8)}`,
          device_name: "Test browser",
          last_used_at: NOW - 1_000,
          expires_at: expiresAt,
        });
      for (const createdAt of [
        NOW - REQUEST_KEY_TTL_MS - 1,
        NOW - REQUEST_KEY_TTL_MS,
      ])
        insertRequestKey(db, {
          agent_id: s.agent.id,
          request_key: `key-${createdAt}`,
          operation: "create_address",
          result: { status: "ok" },
          created_at: createdAt,
        });
      cleanUpEveryDay({ db, now: NOW, wake: () => {}, notify: () => {} });
      return {
        logs: count(db, "audit_logs"),
        sessions: count(db, "sessions"),
        keys: count(db, "request_keys"),
      };
    });
    expect(left).toEqual({ logs: 1, sessions: 1, keys: 1 });
  });

  it("suspends an agent unused for 90 days and records it as automatic", async () => {
    const outcome = await withDb((db) => {
      const idle = agentRow({ last_used_at: NOW - AGENT_INACTIVE_MS - 1 });
      const neverUsed = agentRow({ created_at: NOW - AGENT_INACTIVE_MS - 1 });
      const recent = agentRow({ last_used_at: NOW - AGENT_INACTIVE_MS });
      const revoked = agentRow({
        status: "revoked",
        last_used_at: NOW - AGENT_INACTIVE_MS - 1,
      });
      for (const agent of [idle, neverUsed, recent, revoked])
        insertAgent(db, agent);
      const notices: Notice[] = [];
      cleanUpEveryDay({
        db,
        now: NOW,
        wake: () => {},
        notify: (notice) => notices.push(notice),
      });
      return {
        notices,
        idle: findAgent(db, idle.id),
        neverUsed: findAgent(db, neverUsed.id)?.status,
        recent: findAgent(db, recent.id)?.status,
        revoked: findAgent(db, revoked.id)?.status,
        logs: db.all(
          z.object({
            actor: z.string(),
            agent_id: z.string(),
            action: z.string(),
            result: z.string(),
          }),
          "SELECT actor, agent_id, action, result FROM audit_logs ORDER BY agent_id",
        ),
        idleId: idle.id,
        neverUsedId: neverUsed.id,
      };
    });
    expect(outcome.idle?.status).toBe("suspended");
    expect(outcome.idle?.suspended_reason).toBe("inactive");
    expect(outcome.neverUsed).toBe("suspended");
    expect(outcome.recent).toBe("active");
    expect(outcome.revoked).toBe("revoked");
    expect(outcome.logs).toEqual(
      [outcome.idleId, outcome.neverUsedId].sort().map((agent_id) => ({
        actor: "system",
        agent_id,
        action: "agent_suspended",
        result: "inactive",
      })),
    );
    // The user is told about each one (N06).
    expect(
      outcome.notices
        .map((n) => (n.kind === "agent_suspended" ? n.agent_id : ""))
        .sort(),
    ).toEqual([outcome.idleId, outcome.neverUsedId].sort());
  });
});

describe("deleteMailsPastRetention", () => {
  it("deletes received and sent mails past the keep period, with their files in R2", async () => {
    const prefix = `usr_${randomPart(16)}`;
    const outcome = await withDb(async (db) => {
      const s = setup(db);
      const due = mailRow({
        address_id: s.address.id,
        delete_at: NOW,
        raw_key: `${prefix}/due/raw`,
      });
      const kept = mailRow({
        address_id: s.address.id,
        delete_at: NOW + 1,
        raw_key: `${prefix}/kept/raw`,
      });
      const forever = mailRow({
        address_id: s.address.id,
        delete_at: null,
        raw_key: `${prefix}/forever/raw`,
      });
      for (const mail of [due, kept, forever]) insertMail(db, mail);
      insertAttachment(db, {
        id: newId(AttachmentId),
        mail_id: due.id,
        name: "file.txt",
        type: "text/plain",
        size: 4,
        content_key: `${prefix}/due/a`,
        blocked: null,
        checked: true,
      });
      addCodeFor(db, due.id, s.address.id);
      const sentDue = newId(OutgoingMailId);
      insertOutgoingMail(
        db,
        outgoingRow(s, sentDue, { delete_at: NOW, reply_to_mail_id: due.id }),
      );
      insertOutgoingAttachment(db, {
        id: newId(OutgoingAttachmentId),
        outgoing_mail_id: sentDue,
        name: "file.txt",
        type: "text/plain",
        size: 4,
        content_key: `${prefix}/out/a`,
      });
      const waiting = newId(OutgoingMailId);
      insertOutgoingMail(
        db,
        outgoingRow(s, waiting, { status: "waiting", delete_at: NOW }),
      );
      // A reply that stays, pointing at the sent mail being deleted.
      const reply = mailRow({
        address_id: s.address.id,
        reply_to_outgoing_id: sentDue,
        raw_key: `${prefix}/reply/raw`,
      });
      insertMail(db, reply);
      for (const key of [
        "due/raw",
        "due/a",
        "out/a",
        "kept/raw",
        "forever/raw",
        "reply/raw",
      ])
        await env.FILES.put(`${prefix}/${key}`, "x");

      const deleted = await deleteMailsPastRetention({
        commit: (fn) => db.transaction(() => fn(db)),
        files: env.FILES,
        now: NOW,
      });
      const listed = await env.FILES.list({ prefix: `${prefix}/` });
      return {
        deleted,
        mails: db.all(
          z.object({
            id: z.string(),
            reply_to_outgoing_id: z.string().nullable(),
          }),
          "SELECT id, reply_to_outgoing_id FROM mails ORDER BY id",
        ),
        outgoing: db.all(
          z.object({ id: z.string() }),
          "SELECT id FROM outgoing_mails",
        ),
        attachments:
          count(db, "attachments") + count(db, "outgoing_attachments"),
        codes: count(db, "codes"),
        files: listed.objects.map((o) => o.key.slice(prefix.length + 1)).sort(),
        ids: { kept: kept.id, forever: forever.id, reply: reply.id, waiting },
      };
    });
    expect(outcome.deleted).toBe(2);
    expect(outcome.mails).toEqual(
      [outcome.ids.kept, outcome.ids.forever, outcome.ids.reply]
        .sort()
        .map((id) => ({ id, reply_to_outgoing_id: null })),
    );
    expect(outcome.outgoing).toEqual([{ id: outcome.ids.waiting }]);
    expect(outcome.attachments).toBe(0);
    expect(outcome.codes).toBe(0);
    expect(outcome.files).toEqual(["forever/raw", "kept/raw", "reply/raw"]);
  });

  it("keeps the rows when R2 fails, so the next run tries again", async () => {
    const outcome = await withDb(async (db) => {
      const s = setup(db);
      insertMail(db, mailRow({ address_id: s.address.id, delete_at: NOW }));
      const failing: Pick<R2Bucket, "delete"> = {
        delete: () => Promise.reject(new Error("R2 is down")),
      };
      const error = await deleteMailsPastRetention({
        commit: (fn) => db.transaction(() => fn(db)),
        files: failing,
        now: NOW,
      }).catch((e: unknown) => e);
      return { error, mails: count(db, "mails") };
    });
    expect(outcome.error).toBeInstanceOf(Error);
    expect(outcome.mails).toBe(1);
  });

  it("deletes more than one batch in a run", async () => {
    const outcome = await withDb(async (db) => {
      const s = setup(db);
      for (let i = 0; i < DELETE_BATCH_SIZE + 1; i++)
        insertMail(db, mailRow({ address_id: s.address.id, delete_at: NOW }));
      const deleted = await deleteMailsPastRetention({
        commit: (fn) => db.transaction(() => fn(db)),
        files: env.FILES,
        now: NOW,
      });
      return { deleted, mails: count(db, "mails") };
    });
    expect(outcome).toEqual({ deleted: DELETE_BATCH_SIZE + 1, mails: 0 });
  });
});

describe("jobsAt", () => {
  it("runs the hourly jobs on the hour, and the daily jobs only at 00:00 UTC", () => {
    expect(jobsAt(Date.UTC(2026, 11, 6, 0, 0))).toEqual({
      hourly: true,
      daily: true,
    });
    expect(jobsAt(Date.UTC(2026, 11, 6, 0, 1))).toEqual({
      hourly: false,
      daily: false,
    });
    expect(jobsAt(Date.UTC(2026, 11, 6, 12, 0))).toEqual({
      hourly: true,
      daily: false,
    });
  });
});

describe("runJobsInStore", () => {
  it("wakes ended calls after the write is kept, and runs the daily part only when asked", async () => {
    const outcome = await withDb(async (db) => {
      const s = setup(db);
      const waitId = addArrivalWait(db, s, NOW);
      insertMail(db, mailRow({ address_id: s.address.id, delete_at: NOW }));
      const woken: { key: WakeKey; status: string | undefined }[] = [];
      const deps = {
        db,
        files: env.FILES,
        clock: new FakeClock(NOW),
        waiter: {
          wake: (key: WakeKey) =>
            woken.push({ key, status: findWait(db, waitId)?.status }),
        },
      };
      await runJobsInStore(deps, { hourly: false, daily: false });
      const mailsAfterMinute = count(db, "mails");
      await runJobsInStore(deps, { hourly: true, daily: true });
      return { woken, mailsAfterMinute, mails: count(db, "mails"), waitId };
    });
    expect(outcome.woken).toEqual([
      { key: `wait:${outcome.waitId}`, status: "not_arrived" },
    ]);
    expect(outcome.mailsAfterMinute).toBe(1);
    expect(outcome.mails).toBe(0);
  });
});

function addCodeFor(
  db: Db,
  mailId: ReturnType<typeof mailRow>["id"],
  addressId: ReturnType<typeof setup>["address"]["id"],
) {
  insertCode(db, {
    id: newId(CodeId),
    mail_id: mailId,
    address_id: addressId,
    service_id: null,
    kind: "code",
    value: new ArrayBuffer(8),
    status: "pending",
    received_at: NOW - 60_000,
    expires_at: NOW + 600_000,
  });
}

describe("notifyQuarantineEveryHour", () => {
  const HOUR = 60 * 60 * 1000;

  function pausedAddress(
    db: Db,
    agentId: ReturnType<typeof setup>["agent"]["id"],
    pausedBy: "agent" | "user",
  ) {
    const address = addressRow({
      address: `p${randomPart(10).toLowerCase()}@agent.example.com`,
      status: "paused",
      paused_by: pausedBy,
      paused_at: NOW - 2 * HOUR,
    });
    insertAddress(db, address);
    insertLedgerEntry(db, {
      id: newId(LedgerEntryId),
      agent_id: agentId,
      address_id: address.id,
      service_id: null,
      source: "issued",
      registered_at: 1_000,
    });
    return address.id;
  }

  function quarantined(
    db: Db,
    addressId: ReturnType<typeof pausedAddress>,
    receivedAt: number,
  ) {
    insertMail(
      db,
      mailRow({
        address_id: addressId,
        status: "quarantined",
        quarantine_reason: "paused_address",
        received_at: receivedAt,
      }),
    );
  }

  it("counts the last full hour's mail to addresses the agent paused, not ones the user paused", async () => {
    const outcome = await withDb((db) => {
      const s = setup(db);
      const byAgent = pausedAddress(db, s.agent.id, "agent");
      const byUser = pausedAddress(db, s.agent.id, "user");
      // The run at 01:00:05 looks at 00:00 to 01:00.
      const now = NOW + HOUR + 5_000;
      quarantined(db, byAgent, NOW);
      quarantined(db, byAgent, NOW + HOUR - 1);
      quarantined(db, byAgent, NOW + HOUR); // the next hour
      quarantined(db, byAgent, NOW - 1); // the hour before
      quarantined(db, byUser, NOW + 10);
      const notices: Notice[] = [];
      notifyQuarantineEveryHour({
        db,
        now,
        wake: () => {},
        notify: (notice) => notices.push(notice),
      });
      return { notices, agentId: s.agent.id };
    });
    expect(outcome.notices).toEqual([
      { kind: "quarantine", agent_id: outcome.agentId, count: 2 },
    ]);
  });

  it("runs on the hourly trigger and sends after the write is kept", async () => {
    const outcome = await withDb(async (db) => {
      const s = setup(db);
      const byAgent = pausedAddress(db, s.agent.id, "agent");
      quarantined(db, byAgent, NOW - HOUR + 1);
      const { notifier, notices } = fakeNotifier();
      const deps = {
        db,
        files: env.FILES,
        clock: new FakeClock(NOW),
        waiter: { wake: () => {} },
        notifier,
      };
      await runJobsInStore(deps, { hourly: false, daily: false });
      const afterMinute = notices.length;
      await runJobsInStore(deps, { hourly: true, daily: false });
      return { afterMinute, notices };
    });
    expect(outcome.afterMinute).toBe(0);
    expect(outcome.notices).toMatchObject([{ kind: "quarantine", count: 1 }]);
  });
});

describe("daily update check (I07)", () => {
  it("stores a newer upstream release on the daily trigger, skips null, and swallows errors", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const outcome = await withDb(async (db) => {
        const baseDeps = {
          db,
          files: env.FILES,
          clock: new FakeClock(NOW),
          waiter: { wake: () => {} },
        };

        // Non-daily triggers do not call checkLatestRelease.
        let calls = 0;
        await runJobsInStore(
          {
            ...baseDeps,
            checkLatestRelease: () => {
              calls += 1;
              return Promise.resolve({
                version: "1.1.0",
                url: "https://github.com/Takuma-kaho/1letterbox/releases/tag/v1.1.0",
              });
            },
          },
          { hourly: true, daily: false },
        );
        const callsOnHourly = calls;

        // Daily run with null leaves app_state empty.
        await runJobsInStore(
          { ...baseDeps, checkLatestRelease: () => Promise.resolve(null) },
          { hourly: true, daily: true },
        );
        const afterNull = getLatestRelease(db);

        // Daily run with a release saves it.
        await runJobsInStore(
          {
            ...baseDeps,
            checkLatestRelease: () =>
              Promise.resolve({
                version: "1.1.0",
                url: "https://github.com/Takuma-kaho/1letterbox/releases/tag/v1.1.0",
              }),
          },
          { hourly: true, daily: true },
        );
        const afterRelease = getLatestRelease(db);

        // Daily run that fails logs update_check_failed and keeps the saved release.
        await runJobsInStore(
          {
            ...baseDeps,
            checkLatestRelease: () =>
              Promise.reject(new Error("GitHub unavailable")),
          },
          { hourly: true, daily: true },
        );
        const afterError = getLatestRelease(db);

        return { callsOnHourly, afterNull, afterRelease, afterError };
      });

      expect(outcome.callsOnHourly).toBe(0);
      expect(outcome.afterNull).toBeNull();
      expect(outcome.afterRelease).toEqual({
        version: "1.1.0",
        url: "https://github.com/Takuma-kaho/1letterbox/releases/tag/v1.1.0",
        checked_at: NOW,
      });
      expect(outcome.afterError).toEqual(outcome.afterRelease);
      expect(logSpy).toHaveBeenCalledWith(
        expect.stringContaining('"event":"update_check_failed"'),
      );
    } finally {
      logSpy.mockRestore();
    }
  });
});

describe("following a running update", () => {
  it("follows the update every minute and tells the user once when it fails", async () => {
    const outcome = await withDb(async (db) => {
      const { notifier, notices } = fakeNotifier();
      const clock = new FakeClock();
      const sealed = btoa(
        String.fromCharCode(
          ...(await encryptSecret(
            await importSecretKey(TEST_ENCRYPTION_KEY),
            "github_pat_made_up_0123456789",
            "app_state.update_key",
          )),
        ),
      );
      saveUpdateKey(db, { repo: "me/box", sealed, expires_at: null }, 0);
      saveUpdateRun(
        db,
        {
          target_version: "99.0.0",
          request: "req-made-up",
          started_at: clock.now(),
          state: "running",
          step: "fetch",
        },
        0,
      );
      const asked: string[] = [];
      const deps = {
        db,
        files: env.FILES,
        clock,
        waiter: { wake: () => {} },
        notifier,
        updates: {
          encryption_key: TEST_ENCRYPTION_KEY,
          updater: {
            checkKey: () => Promise.reject(new Error("Not used.")),
            hasLegacySync: () => Promise.reject(new Error("Not used.")),
            start: () => Promise.reject(new Error("Not used.")),
            latestRun: (
              repo: string,
              token: string,
              _since: number,
              request: string,
            ) => {
              asked.push(`${repo} ${token} ${request}`);
              return Promise.resolve({
                status: "completed",
                conclusion: "failure",
                steps: [
                  {
                    name: "Fetch the release",
                    status: "completed",
                    conclusion: "failure",
                  },
                ],
              });
            },
          },
        },
      };
      await runJobsInStore(deps, { hourly: false, daily: false });
      await runJobsInStore(deps, { hourly: false, daily: false });
      return { asked, notices, run: getUpdateRun(db) };
    });
    expect(outcome.asked).toEqual([
      "me/box github_pat_made_up_0123456789 req-made-up",
    ]);
    expect(outcome.run).toMatchObject({ state: "failed", step: "fetch" });
    expect(outcome.notices).toEqual([
      { kind: "update_failed", version: APP_VERSION },
    ]);
  });
});
