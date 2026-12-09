import { describe, expect, it } from "vitest";
import { expiryOf, githubUpdater } from "./github-update";

type Call = { url: string; method: string; body: string | null };

/** A fetch that answers by path, and keeps the calls. */
function fakeFetch(answers: Record<string, () => Response>) {
  const calls: Call[] = [];
  const fetchFn: typeof fetch = (input, init) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    calls.push({
      url,
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? init.body : null,
    });
    const path = new URL(url).pathname;
    const answer = Object.entries(answers).find(([p]) => path.endsWith(p));
    return Promise.resolve(
      answer === undefined ? new Response(null, { status: 404 }) : answer[1](),
    );
  };
  return { fetchFn, calls };
}

const json = (value: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(value), {
    status: 200,
    headers: { "Content-Type": "application/json", ...headers },
  });

describe("githubUpdater", () => {
  it("checks the key and reads when it expires", async () => {
    const { fetchFn, calls } = fakeFetch({
      "/actions/workflows/update.yml": () =>
        json(
          { id: 1 },
          {
            "github-authentication-token-expiration":
              "2027-12-09 10:00:00 +0900",
          },
        ),
    });
    expect(await githubUpdater(fetchFn).checkKey("me/box", "t")).toEqual({
      kind: "ok",
      expires_at: Date.parse("2027-12-09T01:00:00Z"),
    });
    expect(calls[0]?.url).toBe(
      "https://api.github.com/repos/me/box/actions/workflows/update.yml",
    );
    // It asks to start on a ref no branch can have, so nothing starts.
    expect(calls[1]).toMatchObject({ method: "POST" });
    expect(calls[1]?.body).toContain('"ref":"~1letterbox-key-check"');
  });

  it("refuses a key that may read workflows but not start them", async () => {
    const { fetchFn } = fakeFetch({
      "/actions/workflows/update.yml": () => json({ id: 1 }),
      "/dispatches": () => new Response(null, { status: 403 }),
    });
    expect(await githubUpdater(fetchFn).checkKey("me/box", "t")).toEqual({
      kind: "invalid",
    });
  });

  it("reads when the key expires in both forms GitHub writes it", () => {
    const at = (value: string) =>
      expiryOf(
        new Response(null, {
          headers: { "github-authentication-token-expiration": value },
        }),
      );
    expect(at("2026-12-16 13:05:00 UTC")).toBe(
      Date.parse("2026-12-16T13:05:00Z"),
    );
    expect(at("2026-12-16 22:05:00 +0900")).toBe(
      Date.parse("2026-12-16T13:05:00Z"),
    );
    expect(at("soon")).toBeNull();
    expect(expiryOf(new Response(null))).toBeNull();
  });

  it("tells a key GitHub refuses from a copy without the workflow", async () => {
    const refused = fakeFetch({
      "/actions/workflows/update.yml": () =>
        new Response(null, { status: 401 }),
    });
    expect(
      await githubUpdater(refused.fetchFn).checkKey("me/box", "t"),
    ).toEqual({ kind: "invalid" });
    const noWorkflow = fakeFetch({ "/repos/me/box": () => json({}) });
    expect(
      await githubUpdater(noWorkflow.fetchFn).checkKey("me/box", "t"),
    ).toEqual({ kind: "no_workflow" });
    const unseen = fakeFetch({});
    expect(await githubUpdater(unseen.fetchFn).checkKey("me/box", "t")).toEqual(
      { kind: "invalid" },
    );
    expect(
      await githubUpdater(unseen.fetchFn).checkKey("not a repo", "t"),
    ).toEqual({ kind: "invalid" });
    const down = fakeFetch({
      "/actions/workflows/update.yml": () =>
        new Response(null, { status: 500 }),
    });
    await expect(
      githubUpdater(down.fetchFn).checkKey("me/box", "t"),
    ).rejects.toThrow();
  });

  it("starts the workflow on main with the version", async () => {
    const { fetchFn, calls } = fakeFetch({
      "/dispatches": () => new Response(null, { status: 204 }),
    });
    expect(
      await githubUpdater(fetchFn).start("me/box", "t", "v2.1.0", "req1"),
    ).toBe(true);
    expect(calls[0]).toMatchObject({
      method: "POST",
      body: JSON.stringify({
        ref: "main",
        inputs: { version: "v2.1.0", request: "req1" },
      }),
    });
    const refused = fakeFetch({
      "/dispatches": () => new Response(null, { status: 403 }),
    });
    expect(
      await githubUpdater(refused.fetchFn).start(
        "me/box",
        "t",
        "v2.1.0",
        "req1",
      ),
    ).toBe(false);
  });

  it("reads the run of this start with its steps, not an earlier one", async () => {
    const { fetchFn } = fakeFetch({
      "/actions/workflows/update.yml/runs": () =>
        json({
          workflow_runs: [
            {
              id: 6,
              display_title: "Update 1LetterBox to v2.1.0 (req0)",
              status: "completed",
              conclusion: "failure",
              created_at: "2026-12-09T00:00:00Z",
            },
            {
              id: 7,
              display_title: "Update 1LetterBox to v2.1.0 (req1)",
              status: "in_progress",
              conclusion: null,
              created_at: "2026-12-09T00:00:00Z",
            },
          ],
        }),
      "/actions/runs/7/jobs": () =>
        json({
          jobs: [
            {
              steps: [
                {
                  name: "Fetch the release",
                  status: "completed",
                  conclusion: "success",
                },
              ],
            },
          ],
        }),
    });
    expect(
      await githubUpdater(fetchFn).latestRun("me/box", "t", 0, "req1"),
    ).toEqual({
      status: "in_progress",
      conclusion: null,
      steps: [
        {
          name: "Fetch the release",
          status: "completed",
          conclusion: "success",
        },
      ],
    });
    const none = fakeFetch({
      "/actions/workflows/update.yml/runs": () => json({ workflow_runs: [] }),
    });
    expect(
      await githubUpdater(none.fetchFn).latestRun("me/box", "t", 0, "req1"),
    ).toBe(null);
  });

  it("tells whether the copy still has the sync workflow made before v2", async () => {
    const legacy = fakeFetch({
      "/actions/workflows/sync-upstream.yml": () => json({ id: 2 }),
    });
    expect(
      await githubUpdater(legacy.fetchFn).hasLegacySync("me/box", "t"),
    ).toBe(true);
    const none = fakeFetch({});
    expect(await githubUpdater(none.fetchFn).hasLegacySync("me/box", "t")).toBe(
      false,
    );
    expect(
      await githubUpdater(none.fetchFn).hasLegacySync("not a repo", "t"),
    ).toBe(false);
    const down = fakeFetch({
      "/actions/workflows/sync-upstream.yml": () =>
        new Response(null, { status: 500 }),
    });
    await expect(
      githubUpdater(down.fetchFn).hasLegacySync("me/box", "t"),
    ).rejects.toThrow();
  });
});
