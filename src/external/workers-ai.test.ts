import { afterEach, describe, expect, it, vi } from "vitest";
import { askModel, type ModelRunner } from "./workers-ai";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const MESSAGES = [{ role: "user" as const, content: "hello" }];

function runner(run: () => Promise<unknown>): ModelRunner {
  return { run };
}

/** The events logged during the test, as parsed objects. */
function logged(spy: { mock: { calls: unknown[][] } }): unknown[] {
  return spy.mock.calls.map(([line]): unknown =>
    typeof line === "string" ? JSON.parse(line) : line,
  );
}

describe("askModel", () => {
  it("returns the answer text and logs nothing", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    expect(
      await askModel(
        runner(() => Promise.resolve({ response: "ok" })),
        MESSAGES,
      ),
    ).toBe("ok");
    expect(log).not.toHaveBeenCalled();
  });

  it("logs why there is no answer when the call throws", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    expect(
      await askModel(
        runner(() => Promise.reject(new Error("No such model"))),
        MESSAGES,
      ),
    ).toBeNull();
    expect(logged(log)).toEqual([
      { event: "model_failed", model_failure: "error", error_name: "Error" },
    ]);
  });

  it("logs an answer whose shape it does not know", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    expect(
      await askModel(
        runner(() => Promise.resolve({ response: { injection: false } })),
        MESSAGES,
      ),
    ).toBeNull();
    expect(logged(log)).toEqual([
      { event: "model_failed", model_failure: "unexpected_answer" },
    ]);
  });

  it("logs a timeout", async () => {
    vi.useFakeTimers();
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const answer = askModel(
      runner(() => new Promise(() => undefined)),
      MESSAGES,
    );
    await vi.runAllTimersAsync();
    expect(await answer).toBeNull();
    expect(logged(log)).toEqual([
      { event: "model_failed", model_failure: "timeout" },
    ]);
  });
});
