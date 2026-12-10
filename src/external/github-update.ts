// GitHub, for one-click updates of a self-hosted copy: check the key the user
// entered, start the update workflow in the user's repository, and read how
// far it got. The key is a fine-grained token that may only read and start
// workflows (Actions: read and write) on that one repository.
// See docs/04_design/02_internal/02_external_interface.md「9. GitHub」
import { z } from "zod";
import { REPO_PATTERN } from "../shared/inputs";

const TIMEOUT_MS = 10_000;
const API = "https://api.github.com";

/** The workflow in the user's copy that takes a signed release in. */
export const UPDATE_WORKFLOW = "update.yml";
/**
 * The sync workflow of copies made before v2. It takes upstream in without
 * checking a signature, and the update key could start it.
 */
export const LEGACY_SYNC_WORKFLOW = "sync-upstream.yml";

/** A ref no branch can have ("~" is not allowed in Git refs). */
const KEY_CHECK_REF = "~1letterbox-key-check";

/** The steps of update.yml the app shows, by their names in the workflow. */
export const UPDATE_STEP_NAMES = {
  fetch: "Fetch the release",
  verify: "Verify the signature",
  apply: "Update the copy",
} as const;

/** What GitHub says about the key, for the repository. */
export type KeyCheck =
  /** It can start the update workflow. expires_at is null for a key that never expires. */
  | { kind: "ok"; expires_at: number | null }
  /** GitHub does not accept it, or it cannot see the repository. */
  | { kind: "invalid" }
  /** The repository has no update workflow yet (a copy older than v2). */
  | { kind: "no_workflow" };

/** The latest run of the update workflow, with its steps. */
export type UpdateRunInfo = {
  status: string;
  conclusion: string | null;
  steps: { name: string; status: string; conclusion: string | null }[];
};

export type GitHubUpdater = {
  checkKey(repo: string, token: string): Promise<KeyCheck>;
  /** Whether the copy still has the sync workflow of copies made before v2. */
  hasLegacySync(repo: string, token: string): Promise<boolean>;
  /**
   * Start the update workflow. `request` names this start in the run's name,
   * so its run is told from earlier ones. Whether GitHub took the request.
   */
  start(
    repo: string,
    token: string,
    version: string,
    request: string,
  ): Promise<boolean>;
  /**
   * The run of the start named `request`, made at or after `since`, or null
   * when it has not started yet.
   */
  latestRun(
    repo: string,
    token: string,
    since: number,
    request: string,
  ): Promise<UpdateRunInfo | null>;
};

const Runs = z.object({
  workflow_runs: z.array(
    z.object({
      id: z.number().int(),
      display_title: z.string(),
      status: z.string().nullable(),
      conclusion: z.string().nullable(),
      created_at: z.string(),
    }),
  ),
});

const Jobs = z.object({
  jobs: z.array(
    z.object({
      steps: z
        .array(
          z.object({
            name: z.string(),
            status: z.string(),
            conclusion: z.string().nullable(),
          }),
        )
        .optional(),
    }),
  ),
});

function headers(token: string): HeadersInit {
  return {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "User-Agent": "1letterbox",
    "X-GitHub-Api-Version": "2022-11-28",
  };
}

/**
 * When the key stops working, from the header GitHub adds to answers:
 * "2027-12-09 10:00:00 UTC" or "2027-12-09 10:00:00 +0900". No header: the
 * key never expires.
 */
export function expiryOf(response: Response): number | null {
  const header = response.headers.get("github-authentication-token-expiration");
  if (header === null) return null;
  const match =
    /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) (UTC|[+-]\d{4})$/.exec(
      header.trim(),
    );
  if (match === null) return null;
  const [, date, time, zone] = match;
  const offset =
    zone === "UTC" || zone === undefined
      ? "Z"
      : `${zone.slice(0, 3)}:${zone.slice(3)}`;
  const at = Date.parse(`${date}T${time}${offset}`);
  return Number.isNaN(at) ? null : at;
}

export function githubUpdater(fetchFn: typeof fetch = fetch): GitHubUpdater {
  const get = (path: string, token: string) =>
    fetchFn(`${API}${path}`, {
      headers: headers(token),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  const workflow = (repo: string, name: string = UPDATE_WORKFLOW) =>
    `/repos/${repo}/actions/workflows/${name}`;
  return {
    async checkKey(repo, token) {
      if (!REPO_PATTERN.test(repo)) return { kind: "invalid" };
      const response = await get(workflow(repo), token);
      if (response.status === 404) {
        // The repository may be out of the key's reach, or the workflow missing.
        const repoResponse = await get(`/repos/${repo}`, token);
        return repoResponse.ok ? { kind: "no_workflow" } : { kind: "invalid" };
      }
      if (response.status === 401 || response.status === 403)
        return { kind: "invalid" };
      if (!response.ok) throw new Error("GitHub key check failed.");
      // A key that may only read workflows cannot start one. Asked to start
      // on a ref no branch can have, GitHub refuses such a key (403) and
      // starts nothing for any key. Other answers are taken as able to start:
      // [Update] says so if it cannot.
      const probe = await fetchFn(`${API}${workflow(repo)}/dispatches`, {
        method: "POST",
        headers: { ...headers(token), "Content-Type": "application/json" },
        body: JSON.stringify({
          ref: KEY_CHECK_REF,
          inputs: { version: "v0.0.0" },
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (probe.status === 401 || probe.status === 403)
        return { kind: "invalid" };
      return { kind: "ok", expires_at: expiryOf(response) };
    },
    async hasLegacySync(repo, token) {
      if (!REPO_PATTERN.test(repo)) return false;
      const response = await get(workflow(repo, LEGACY_SYNC_WORKFLOW), token);
      if (response.status === 404) return false;
      if (!response.ok) throw new Error("GitHub workflow check failed.");
      return true;
    },
    async start(repo, token, version, request) {
      const response = await fetchFn(`${API}${workflow(repo)}/dispatches`, {
        method: "POST",
        headers: { ...headers(token), "Content-Type": "application/json" },
        body: JSON.stringify({ ref: "main", inputs: { version, request } }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.status === 401 || response.status === 403) return false;
      if (response.status === 404 || response.status === 422) return false;
      if (!response.ok) throw new Error("GitHub workflow start failed.");
      return true;
    },
    async latestRun(repo, token, since, request) {
      // GitHub's clock may differ from ours a little; the name tells the run.
      const created = new Date(since - 60_000).toISOString();
      const response = await get(
        `${workflow(repo)}/runs?event=workflow_dispatch&per_page=20&created=>=${created}`,
        token,
      );
      if (!response.ok) throw new Error("GitHub run request failed.");
      const run = Runs.parse(await response.json()).workflow_runs.find((r) =>
        r.display_title.includes(request),
      );
      if (run === undefined) return null;
      const jobsResponse = await get(
        `/repos/${repo}/actions/runs/${run.id}/jobs`,
        token,
      );
      if (!jobsResponse.ok) throw new Error("GitHub jobs request failed.");
      const jobs = Jobs.parse(await jobsResponse.json()).jobs;
      return {
        status: run.status ?? "queued",
        conclusion: run.conclusion,
        steps: jobs.flatMap((job) => job.steps ?? []),
      };
    },
  };
}
