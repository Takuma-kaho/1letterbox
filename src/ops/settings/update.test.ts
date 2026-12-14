// One-click updates: the key, starting the workflow, and following it.
import { describe, expect, it } from "vitest";
import { approvalHarness } from "../../../test/helpers/approvals";
import { withDb } from "../../../test/helpers/db";
import { fakeNotifier } from "../../../test/helpers/notifier";
import { userRow } from "../../../test/helpers/rows";
import type {
  GitHubUpdater,
  KeyCheck,
  UpdateRunInfo,
} from "../../external/github-update";
import { SCREEN_API } from "../../shared/screen-api";
import { APP_VERSION } from "../../shared/version";
import {
  getUpdateKey,
  getUpdateRun,
  saveLatestRelease,
  saveUpdateRun,
} from "../../store/app-state";
import type { Db } from "../../store/db";
import { insertUser } from "../../store/users";
import { getHomeSummary } from "./home-summary";
import {
  advanceUpdate,
  UPDATE_START_TIMEOUT_MS,
  UPDATE_TIMEOUT_MS,
  getUpdateStatus,
  progressOf,
  removeUpdateKey,
  setUpdateKey,
  startUpdate,
} from "./update";

const NEWER = "99.0.0";
const RUN = {
  target_version: NEWER,
  request: "req-made-up",
  started_at: 0,
  state: "running" as const,
  step: "fetch" as const,
};

function info(
  status: string,
  conclusion: string | null,
  steps: [string, string, string | null][],
): UpdateRunInfo {
  return {
    status,
    conclusion,
    steps: steps.map(([name, s, c]) => ({ name, status: s, conclusion: c })),
  };
}

/** A GitHub that answers as told, and keeps what it was asked. */
function fakeUpdater(answers: {
  check?: KeyCheck;
  legacySync?: boolean;
  start?: boolean | "throw";
  run?: UpdateRunInfo | null;
}) {
  const calls: string[] = [];
  const requests: string[] = [];
  const updater: GitHubUpdater = {
    checkKey: (repo, token) => {
      calls.push(`check ${repo} ${token}`);
      return Promise.resolve(answers.check ?? { kind: "ok", expires_at: null });
    },
    hasLegacySync: (repo) => {
      calls.push(`legacy ${repo}`);
      return Promise.resolve(answers.legacySync ?? false);
    },
    start: (repo, token, version, request) => {
      calls.push(`start ${repo} ${token} ${version}`);
      requests.push(request);
      return answers.start === "throw"
        ? Promise.reject(new Error("GitHub is down."))
        : Promise.resolve(answers.start ?? true);
    },
    latestRun: (repo, token, _since, request) => {
      calls.push(`run ${repo} ${token} ${request}`);
      return Promise.resolve(answers.run ?? null);
    },
  };
  return { updater, calls, requests };
}

const OPS = [
  getUpdateStatus,
  setUpdateKey,
  removeUpdateKey,
  startUpdate,
  getHomeSummary,
];

async function setup(db: Db, updater?: GitHubUpdater) {
  insertUser(db, userRow());
  const { notifier, notices } = fakeNotifier();
  const t = await approvalHarness(db, OPS, undefined, undefined, {
    notifier,
    ...(updater === undefined ? {} : { github_updater: updater }),
  });
  return { ...t, notices };
}

const TOKEN = "github_pat_made_up_0123456789";

describe("progressOf", () => {
  it("follows the steps of the workflow", () => {
    expect(progressOf(RUN, null, 1_000, "1.0.0").step).toBe("fetch");
    expect(
      progressOf(
        RUN,
        info("in_progress", null, [
          ["Fetch the release", "completed", "success"],
          ["Verify the signature", "in_progress", null],
        ]),
        1_000,
        "1.0.0",
      ),
    ).toMatchObject({ state: "running", step: "verify" });
    expect(
      progressOf(RUN, info("completed", "success", []), 1_000, "1.0.0"),
    ).toMatchObject({ state: "running", step: "deploy" });
    expect(progressOf(RUN, undefined, 1_000, "1.0.0")).toEqual(RUN);
  });

  it("is done once the version asked for runs", () => {
    expect(progressOf(RUN, undefined, 1_000, NEWER)).toMatchObject({
      state: "done",
    });
    const failed = { ...RUN, state: "failed" as const };
    expect(progressOf(failed, null, 1_000, NEWER)).toEqual(failed);
  });

  it("fails at the step that failed, or when it takes too long", () => {
    expect(
      progressOf(
        RUN,
        info("completed", "failure", [
          ["Fetch the release", "completed", "success"],
          ["Verify the signature", "completed", "failure"],
          ["Update the copy", "completed", "skipped"],
        ]),
        1_000,
        "1.0.0",
      ),
    ).toMatchObject({ state: "failed", step: "verify" });
    expect(
      progressOf(RUN, info("completed", "cancelled", []), 1_000, "1.0.0"),
    ).toMatchObject({ state: "failed", step: "fetch" });
    expect(
      progressOf(RUN, null, UPDATE_START_TIMEOUT_MS + 1, "1.0.0"),
    ).toMatchObject({ state: "failed", step: "fetch" });
    expect(
      progressOf(
        RUN,
        info("completed", "success", []),
        UPDATE_TIMEOUT_MS + 1,
        "1.0.0",
      ),
    ).toMatchObject({ state: "failed", step: "deploy" });
    expect(
      progressOf(
        { ...RUN, step: "verify" },
        undefined,
        UPDATE_TIMEOUT_MS + 1,
        "1.0.0",
      ),
    ).toMatchObject({ state: "failed", step: "verify" });
    expect(
      progressOf(
        RUN,
        info("in_progress", null, []),
        UPDATE_TIMEOUT_MS + 1,
        "1.0.0",
      ),
    ).toMatchObject({ state: "failed", step: "fetch" });
  });
});

describe("advanceUpdate", () => {
  it("does not take what GitHub said about an earlier start for this one", async () => {
    const failed = info("completed", "failure", [
      ["Fetch the release", "completed", "failure"],
    ]);
    const outcome = await withDb((db) => {
      const notices: unknown[] = [];
      const ctx = { db, now: 1_000, notify: (n: unknown) => notices.push(n) };
      saveUpdateRun(db, { ...RUN, request: "req-again" }, 0);
      const stale = advanceUpdate(
        ctx,
        { request: "req-made-up", info: failed },
        "1.0.0",
      );
      const current = advanceUpdate(
        ctx,
        { request: "req-again", info: failed },
        "1.0.0",
      );
      return Promise.resolve({ stale, current, notices });
    });
    expect(outcome.stale).toMatchObject({ state: "running", step: "fetch" });
    expect(outcome.current).toMatchObject({ state: "failed", step: "fetch" });
    expect(outcome.notices).toHaveLength(1);
  });
});

describe("the update key", () => {
  it("is checked with GitHub and kept encrypted, never shown again", async () => {
    const { updater, calls } = fakeUpdater({
      check: { kind: "ok", expires_at: Date.parse("2027-12-09T00:00:00Z") },
    });
    const outcome = await withDb(async (db) => {
      const t = await setup(db, updater);
      const saved = await t.userCall("set_update_key", {
        repo: "me/1letterbox",
        token: TOKEN,
      });
      const status = await t.userCall("get_update_status", {});
      const kept = getUpdateKey(db);
      const removed = await t.userCall("remove_update_key", {});
      return { saved, status, kept, removed, after: getUpdateKey(db) };
    });
    expect(calls).toEqual([
      `check me/1letterbox ${TOKEN}`,
      "legacy me/1letterbox",
    ]);
    expect(outcome.saved).toMatchObject({ result: { status: "ok" } });
    expect(outcome.status).toMatchObject({
      result: {
        data: {
          key: {
            repo: "me/1letterbox",
            expires_at: "2027-12-09T00:00:00.000Z",
            legacy_sync: false,
          },
        },
      },
    });
    expect(JSON.stringify(outcome.status)).not.toContain(TOKEN);
    expect(JSON.stringify(outcome.kept)).not.toContain(TOKEN);
    expect(outcome.removed).toMatchObject({ result: { status: "ok" } });
    expect(outcome.after).toBeNull();
  });

  it("refuses a key GitHub does not take, and says when the copy has no update workflow", async () => {
    const answers = await withDb(async (db) => {
      const results = [];
      for (const check of [
        { kind: "invalid" },
        { kind: "no_workflow" },
      ] as const) {
        const { updater } = fakeUpdater({ check });
        const t = await setup(db, updater);
        results.push(
          await t.userCall("set_update_key", {
            repo: "me/1letterbox",
            token: TOKEN,
          }),
        );
        db.run("DELETE FROM users");
      }
      const offline = await setup(db);
      results.push(
        await offline.userCall("set_update_key", {
          repo: "me/1letterbox",
          token: TOKEN,
        }),
      );
      return { results, key: getUpdateKey(db) };
    });
    expect(answers.results).toMatchObject([
      { result: { status: "invalid_input", message_id: "E08" } },
      { result: { status: "not_available", message_id: "E09" } },
      { result: { status: "not_available", message_id: "E02" } },
    ]);
    expect(answers.key).toBeNull();
  });

  it("says when the copy still has the sync workflow made before v2", async () => {
    const status = await withDb(async (db) => {
      const t = await setup(db, fakeUpdater({ legacySync: true }).updater);
      await t.userCall("set_update_key", {
        repo: "me/1letterbox",
        token: TOKEN,
      });
      return t.userCall("get_update_status", {});
    });
    expect(status).toMatchObject({
      result: { data: { key: { legacy_sync: true } } },
    });
  });

  it("is warned about on Home within 30 days of its end", async () => {
    const DAY = 24 * 60 * 60 * 1000;
    const NOW = Date.UTC(2026, 10, 30);
    const outcome = await withDb(async (db) => {
      const t = await setup(
        db,
        fakeUpdater({
          check: { kind: "ok", expires_at: NOW + 7 * DAY },
        }).updater,
      );
      await t.userCall("set_update_key", {
        repo: "me/1letterbox",
        token: TOKEN,
      });
      return t.userCall("get_home_summary", {});
    });
    if (outcome.kind !== "result") throw new Error("Expected a result.");
    const { warnings } = SCREEN_API.get_home_summary.output.parse(
      outcome.result.data,
    );
    expect(warnings.find((w) => w.id === "W11")).toEqual({
      id: "W11",
      days: 7,
    });
  });
});

describe("start_update and following it", () => {
  it("starts the workflow for the newest release, then follows it to the end", async () => {
    const run = info("completed", "failure", [
      ["Fetch the release", "completed", "success"],
      ["Verify the signature", "completed", "failure"],
    ]);
    const { updater, calls, requests } = fakeUpdater({ run });
    const outcome = await withDb(async (db) => {
      const t = await setup(db, updater);
      await t.userCall("set_update_key", {
        repo: "me/1letterbox",
        token: TOKEN,
      });
      saveLatestRelease(db, { version: NEWER, url: "https://github.com/x" }, 0);
      const started = await t.userCall("start_update", {});
      const running = getUpdateRun(db);
      const status = await t.userCall("get_update_status", {});
      // Asked again, a failed update is not told twice.
      await t.userCall("get_update_status", {});
      return { started, running, status, notices: t.notices };
    });
    expect(calls).toContain(`start me/1letterbox ${TOKEN} v${NEWER}`);
    // The run is read by the name of this start.
    expect(requests).toHaveLength(1);
    expect(calls).toContain(`run me/1letterbox ${TOKEN} ${requests[0]}`);
    expect(outcome.started).toMatchObject({ result: { status: "ok" } });
    expect(outcome.running).toMatchObject({
      target_version: NEWER,
      request: requests[0],
      state: "running",
      step: "fetch",
    });
    expect(outcome.status).toMatchObject({
      result: {
        data: {
          current_version: APP_VERSION,
          latest: { version: NEWER },
          run: { target_version: NEWER, state: "failed", step: "verify" },
        },
      },
    });
    expect(outcome.notices).toEqual([
      { kind: "update_failed", version: APP_VERSION },
    ]);
  });

  it("does not start without a newer release, a key GitHub takes, or GitHub", async () => {
    const outcome = await withDb(async (db) => {
      const refused = fakeUpdater({ start: false });
      const t = await setup(db, refused.updater);
      const nothing = await t.userCall("start_update", {});
      saveLatestRelease(db, { version: NEWER, url: "https://github.com/x" }, 0);
      const noKey = await t.userCall("start_update", {});
      await t.userCall("set_update_key", {
        repo: "me/1letterbox",
        token: TOKEN,
      });
      const notTaken = await t.userCall("start_update", {});
      db.run("DELETE FROM users");
      const down = await setup(db, fakeUpdater({ start: "throw" }).updater);
      await down.userCall("set_update_key", {
        repo: "me/1letterbox",
        token: TOKEN,
      });
      const unreachable = await down.userCall("start_update", {});
      return {
        nothing,
        noKey,
        notTaken,
        unreachable,
        run: getUpdateRun(db),
      };
    });
    expect(outcome.nothing).toMatchObject({ result: { status: "not_found" } });
    expect(outcome.noKey).toMatchObject({
      result: { status: "invalid_input", message_id: "E08" },
    });
    expect(outcome.notTaken).toMatchObject({
      result: { status: "invalid_input", message_id: "E08" },
    });
    expect(outcome.unreachable).toMatchObject({
      result: { status: "not_available", message_id: "E02" },
    });
    expect(outcome.run).toBeNull();
  });

  it("is done once this version is the one asked for", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db, fakeUpdater({}).updater);
      saveUpdateRun(db, { ...RUN, target_version: APP_VERSION }, 0);
      return t.userCall("get_update_status", {});
    });
    expect(outcome).toMatchObject({
      result: { data: { run: { state: "done" } } },
    });
  });

  it("is for the user only", async () => {
    const outcome = await withDb(async (db) => {
      const t = await setup(db, fakeUpdater({}).updater);
      return t.agentCall("start_update", {});
    });
    expect(outcome).toMatchObject({ result: { status: "not_available" } });
  });
});
