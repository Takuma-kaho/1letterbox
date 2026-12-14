// One-click updates of a self-hosted copy (v2 stage 3). The app cannot change
// its own code on Cloudflare, so [Update] starts the update workflow in the
// user's GitHub copy with a key that may only start workflows. The workflow
// takes in a release only after checking its signature; Cloudflare Workers
// Builds then deploys the copy. Until the new version runs, the old one keeps
// running, so a failure leaves the app as it was, and the user is told.
//
// How far an update got is read from GitHub when the screen asks and every
// minute while it runs, and kept in app_state. It is done once this version
// is the one asked for.
// See docs/04_design/01_external/08_setup_operation.md「4-1. セルフホスト版」 and
// docs/04_design/02_internal/02_external_interface.md「9. GitHub」
import type {
  GitHubUpdater,
  KeyCheck,
  UpdateRunInfo,
} from "../../external/github-update";
import { UPDATE_STEP_NAMES } from "../../external/github-update";
import {
  decryptSecret,
  encryptSecret,
  importSecretKey,
} from "../../shared/crypto";
import {
  SCREEN_API,
  type ParsedScreenInput,
  type ScreenOutput,
} from "../../shared/screen-api";
import { randomPart } from "../../shared/ids";
import { toIso } from "../../shared/time";
import { APP_VERSION, isNewerVersion } from "../../shared/version";
import {
  deleteUpdateKey,
  getLatestRelease,
  getUpdateKey,
  getUpdateRun,
  saveUpdateKey,
  saveUpdateRun,
  type UpdateKeyState,
  type UpdateRunState,
} from "../../store/app-state";
import type { UpdateStep } from "../../shared/codes";
import type { Db } from "../../store/db";
import { errorNameOf, logEvent } from "../../shared/logger";
import type {
  OperationConfig,
  OperationContext,
  OperationDefinition,
} from "../core/operation";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Where the key is kept, bound to its encryption. */
const KEY_SECRET_CONTEXT = "app_state.update_key";
/** Without a workflow run this long after [Update], the update failed to start. */
export const UPDATE_START_TIMEOUT_MS = 10 * MINUTE;
/** Without the new version running this long after [Update], it failed. */
export const UPDATE_TIMEOUT_MS = 30 * MINUTE;
/** The key's end is shown this long before it comes (W11). */
export const UPDATE_KEY_WARNING_MS = 30 * DAY;

/** The workflow's run, or undefined when GitHub could not be asked now. */
type RunInfo = UpdateRunInfo | null | undefined;

/**
 * What GitHub said about the run of one start (named by its request), read
 * before the transaction. Undefined when GitHub could not be asked.
 */
export type RunReading =
  { request: string; info: UpdateRunInfo | null } | undefined;

/** What the status reads from GitHub before the transaction. */
type StatusPrepared = {
  reading: RunReading;
  /** Whether the copy still has the old sync workflow; null when unknown. */
  legacy_sync: boolean | null;
};

/**
 * The next state of a running update from what GitHub says. A version at
 * least the one asked for is running: done. Otherwise the step the
 * workflow is at, or the step it failed at.
 */
export function progressOf(
  run: UpdateRunState,
  info: RunInfo,
  now: number,
  appVersion: string = APP_VERSION,
): UpdateRunState {
  if (run.state !== "running") return run;
  if (!isNewerVersion(run.target_version, appVersion))
    return { ...run, state: "done", step: "deploy" };
  const failed = (step: UpdateStep): UpdateRunState => ({
    ...run,
    state: "failed",
    step,
  });
  const late = now - run.started_at > UPDATE_TIMEOUT_MS;
  if (info === undefined) return late ? failed(run.step) : run;
  if (info === null)
    return now - run.started_at > UPDATE_START_TIMEOUT_MS
      ? failed("fetch")
      : { ...run, step: "fetch" };
  const steps = (
    [
      ["fetch", UPDATE_STEP_NAMES.fetch],
      ["verify", UPDATE_STEP_NAMES.verify],
      ["deploy", UPDATE_STEP_NAMES.apply],
    ] as const
  ).map(([step, name]) => ({
    step,
    found: info.steps.find((s) => s.name === name),
  }));
  if (info.status === "completed") {
    if (info.conclusion === "success")
      return late ? failed("deploy") : { ...run, step: "deploy" };
    const at = steps.find(
      ({ found }) =>
        found !== undefined &&
        found.conclusion !== "success" &&
        found.conclusion !== "skipped",
    );
    return failed(at?.step ?? run.step);
  }
  const at = steps.find(
    ({ found }) => found === undefined || found.status !== "completed",
  );
  return late
    ? failed(at?.step ?? run.step)
    : { ...run, step: at?.step ?? "fetch" };
}

/**
 * Keep the next state of a running update, and tell the user once when it
 * failed. Runs inside the transaction.
 */
export function advanceUpdate(
  ctx: Pick<OperationContext, "db" | "now" | "notify">,
  reading: RunReading,
  appVersion: string = APP_VERSION,
): UpdateRunState | null {
  const run = getUpdateRun(ctx.db);
  if (run === null || run.state !== "running") return run;
  // The user may have started again since GitHub was asked: what it said
  // about another start says nothing about this one.
  const info = reading?.request === run.request ? reading.info : undefined;
  const next = progressOf(run, info, ctx.now, appVersion);
  if (next.state !== run.state || next.step !== run.step) {
    saveUpdateRun(ctx.db, next, ctx.now);
    if (next.state === "failed")
      ctx.notify({ kind: "update_failed", version: appVersion });
  }
  return next;
}

/** The key's token, or null when there is none or it cannot be read. */
async function tokenOf(
  key: UpdateKeyState,
  encryptionKey: string,
): Promise<string | null> {
  try {
    return await decryptSecret(
      await importSecretKey(encryptionKey),
      Uint8Array.from(atob(key.sealed), (c) => c.charCodeAt(0)),
      KEY_SECRET_CONTEXT,
    );
  } catch {
    return null;
  }
}

/**
 * Ask GitHub how far the running update got, for its start. The info is
 * null when the workflow has not started yet; the reading is undefined when
 * there is nothing to ask or GitHub could not be asked.
 */
export async function readUpdateRun(
  db: Db,
  encryptionKey: string,
  updater: GitHubUpdater | undefined,
): Promise<RunReading> {
  const run = getUpdateRun(db);
  const key = getUpdateKey(db);
  if (run?.state !== "running" || key === null || updater === undefined)
    return undefined;
  const token = await tokenOf(key, encryptionKey);
  if (token === null) return undefined;
  try {
    return {
      request: run.request,
      info: await updater.latestRun(
        key.repo,
        token,
        run.started_at,
        run.request,
      ),
    };
  } catch (error) {
    logEvent("update_check_failed", { error_name: errorNameOf(error) });
    return undefined;
  }
}

type StatusOutput = ScreenOutput<"get_update_status">;

/**
 * Whether the copy still has the sync workflow of copies made before v2,
 * which the key could start. Asked only while no update runs.
 */
async function readLegacySync(
  db: Db,
  encryptionKey: string,
  updater: GitHubUpdater | undefined,
): Promise<boolean | null> {
  const key = getUpdateKey(db);
  if (key === null || updater === undefined) return null;
  if (getUpdateRun(db)?.state === "running") return null;
  const token = await tokenOf(key, encryptionKey);
  if (token === null) return null;
  try {
    return await updater.hasLegacySync(key.repo, token);
  } catch (error) {
    logEvent("update_check_failed", { error_name: errorNameOf(error) });
    return null;
  }
}

function statusOf(
  db: Db,
  run: UpdateRunState | null,
  legacySync: boolean | null,
): StatusOutput {
  const latest = getLatestRelease(db);
  const key = getUpdateKey(db);
  return {
    current_version: APP_VERSION,
    latest:
      latest !== null && isNewerVersion(latest.version, APP_VERSION)
        ? { version: latest.version, release_url: latest.url }
        : null,
    key:
      key === null
        ? null
        : {
            repo: key.repo,
            expires_at: key.expires_at === null ? null : toIso(key.expires_at),
            legacy_sync: legacySync === true,
          },
    run:
      run === null
        ? null
        : {
            target_version: run.target_version,
            state: run.state,
            step: run.step,
          },
  };
}

/** get_update_status: the version, the key, and how far an update got. */
export const getUpdateStatus: OperationDefinition<
  ParsedScreenInput<"get_update_status">,
  StatusOutput,
  StatusPrepared
> = {
  name: "get_update_status",
  actors: ["user"],
  input: SCREEN_API.get_update_status.input,
  // It keeps how far a running update got.
  writes: true,
  tier: () => 3,
  inScope: () => true,
  async prepare(config, _raw, db) {
    if (db === undefined) return { reading: undefined, legacy_sync: null };
    return {
      reading: await readUpdateRun(
        db,
        config.encryption_key,
        config.github_updater,
      ),
      legacy_sync: await readLegacySync(
        db,
        config.encryption_key,
        config.github_updater,
      ),
    };
  },
  run(ctx, _input, prepared) {
    const run = advanceUpdate(ctx, prepared.reading);
    return {
      status: "ok",
      data: statusOf(ctx.db, run, prepared.legacy_sync),
      message_id: "I05",
    };
  },
  storedResult: (result) => ({
    status: result.status,
    message_id: result.message_id,
  }),
};

type KeyPrepared =
  | { kind: "checked"; check: KeyCheck; sealed: string }
  | { kind: "unreachable" };

/** set_update_key: check the key with GitHub, then keep it encrypted. */
export const setUpdateKey: OperationDefinition<
  ParsedScreenInput<"set_update_key">,
  never,
  KeyPrepared
> = {
  name: "set_update_key",
  actors: ["user"],
  input: SCREEN_API.set_update_key.input,
  writes: true,
  tier: () => 3,
  inScope: () => true,
  async prepare(config, raw) {
    const parsed = SCREEN_API.set_update_key.input.safeParse(raw);
    if (!parsed.success || config.github_updater === undefined)
      return { kind: "unreachable" };
    try {
      const check = await config.github_updater.checkKey(
        parsed.data.repo,
        parsed.data.token,
      );
      const sealed = await encryptSecret(
        await importSecretKey(config.encryption_key),
        parsed.data.token,
        KEY_SECRET_CONTEXT,
      );
      return { kind: "checked", check, sealed: toBase64(sealed) };
    } catch (error) {
      logEvent("update_check_failed", { error_name: errorNameOf(error) });
      return { kind: "unreachable" };
    }
  },
  run(ctx, input, prepared) {
    if (prepared.kind === "unreachable")
      return { status: "not_available", message_id: "E02" };
    switch (prepared.check.kind) {
      case "invalid":
        return { status: "invalid_input", message_id: "E08" };
      case "no_workflow":
        return { status: "not_available", message_id: "E09" };
      case "ok":
        saveUpdateKey(
          ctx.db,
          {
            repo: input.repo,
            sealed: prepared.sealed,
            expires_at: prepared.check.expires_at,
          },
          ctx.now,
        );
        return { status: "ok", message_id: "I05" };
    }
  },
  storedResult: (result) => result,
};

/** remove_update_key: forget the key. */
export const removeUpdateKey: OperationDefinition<
  ParsedScreenInput<"remove_update_key">,
  never
> = {
  name: "remove_update_key",
  actors: ["user"],
  input: SCREEN_API.remove_update_key.input,
  writes: true,
  tier: () => 3,
  inScope: () => true,
  run(ctx) {
    deleteUpdateKey(ctx.db);
    return { status: "ok", message_id: "I05" };
  },
  storedResult: (result) => result,
};

type StartPrepared =
  | { kind: "started"; version: string; request: string }
  | { kind: "refused" }
  | { kind: "nothing" }
  | { kind: "unreachable" };

/**
 * start_update: start the update workflow for the newest release. Only a
 * person can: agents never update the app.
 */
export const startUpdate: OperationDefinition<
  ParsedScreenInput<"start_update">,
  never,
  StartPrepared
> = {
  name: "start_update",
  actors: ["user"],
  input: SCREEN_API.start_update.input,
  writes: true,
  tier: () => 3,
  inScope: () => true,
  prepare: (config, _raw, db) => startWorkflow(config, db),
  run(ctx, _input, prepared) {
    switch (prepared.kind) {
      case "nothing":
        return { status: "not_found", message_id: "I05" };
      case "refused":
        return { status: "invalid_input", message_id: "E08" };
      case "unreachable":
        return { status: "not_available", message_id: "E02" };
      case "started":
        saveUpdateRun(
          ctx.db,
          {
            target_version: prepared.version,
            request: prepared.request,
            started_at: ctx.now,
            state: "running",
            step: "fetch",
          },
          ctx.now,
        );
        return { status: "ok", message_id: "I05" };
    }
  },
  storedResult: (result) => result,
};

async function startWorkflow(
  config: OperationConfig,
  db: Db | undefined,
): Promise<StartPrepared> {
  if (db === undefined || config.github_updater === undefined)
    return { kind: "unreachable" };
  const latest = getLatestRelease(db);
  if (latest === null || !isNewerVersion(latest.version, APP_VERSION))
    return { kind: "nothing" };
  const key = getUpdateKey(db);
  const token = key === null ? null : await tokenOf(key, config.encryption_key);
  if (key === null || token === null) return { kind: "refused" };
  const request = randomPart(16);
  try {
    const started = await config.github_updater.start(
      key.repo,
      token,
      `v${latest.version}`,
      request,
    );
    return started
      ? { kind: "started", version: latest.version, request }
      : { kind: "refused" };
  } catch (error) {
    logEvent("update_check_failed", { error_name: errorNameOf(error) });
    return { kind: "unreachable" };
  }
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
