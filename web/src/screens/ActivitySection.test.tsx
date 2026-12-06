import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentId, AuditLogId, newId } from "../../../src/shared/ids";
import type { ScreenLogItem } from "../../../src/shared/screen-api";
import { parseScreenResult, type ScreenApiClient } from "../lib/api";
import { AppProvider } from "../shell/AppContext";
import { LOGS_PAGE_SIZE } from "./ActivitySection";
import { SettingsScreen } from "./SettingsScreen";

afterEach(() => {
  cleanup();
});

const AGENT = newId(AgentId);

function log(overrides: Partial<ScreenLogItem> = {}): ScreenLogItem {
  return {
    log_id: newId(AuditLogId),
    at: "2026-12-06T03:00:00.000Z",
    actor: "agent",
    agent_id: AGENT,
    agent_name: "Test agent",
    action: "tool_called",
    operation: "get_code",
    result: "ok",
    target_id: null,
    ...overrides,
  };
}

/** A screen API that returns pages of logs and keeps the calls. */
function fakeApi(
  pages: { logs: ScreenLogItem[]; next_cursor: string | null }[],
) {
  const calls: { operation: string; input: unknown }[] = [];
  let page = 0;
  const api: ScreenApiClient = {
    call(operation, input) {
      calls.push({ operation, input });
      const raw =
        operation === "list_logs"
          ? {
              status: "ok",
              message_id: "I05",
              data: pages[Math.min(page++, pages.length - 1)],
            }
          : { status: "ok", message_id: "I05" };
      const result = parseScreenResult(operation, raw);
      return Promise.resolve(
        result === null
          ? { kind: "network_error", message_id: "E02" }
          : { kind: "result", result },
      );
    },
  };
  return { api, calls };
}

async function renderHistory(api: ScreenApiClient) {
  render(
    <AppProvider api={api} navigate={vi.fn()} locale="en">
      <SettingsScreen tab="activity" />
    </AppProvider>,
  );
  await act(() => Promise.resolve());
}

function logCalls(calls: { operation: string; input: unknown }[]) {
  return calls.filter((c) => c.operation === "list_logs").map((c) => c.input);
}

describe("ActivitySection", () => {
  it("shows who did what, the result, and what it was about", async () => {
    const { api } = fakeApi([
      {
        logs: [
          log(),
          log({
            actor: "system",
            action: "agent_suspended",
            operation: null,
            result: "anomaly",
          }),
          log({
            actor: "user",
            agent_id: null,
            agent_name: null,
            action: "setting_changed",
            operation: null,
            result: "something_new",
          }),
        ],
        next_cursor: null,
      },
    ]);
    await renderHistory(api);
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(3);
    const [first, second, third] = rows.map((r) =>
      within(r)
        .getAllByRole("cell")
        .map((c) => c.textContent),
    );
    expect(first?.slice(1)).toEqual([
      "Test agent",
      "Used a tool（get_code）",
      "Done",
      "—",
    ]);
    expect(second?.slice(1)).toEqual([
      "Automatic",
      "Stopped a connection",
      "Unusual behaviour",
      "Test agent",
    ]);
    // A result with no label is shown as it is.
    expect(third?.slice(1)).toEqual([
      "You",
      "Changed a setting",
      "something_new",
      "—",
    ]);
  });

  it("asks for 50 at a time, and loads the next page when asked", async () => {
    const { api, calls } = fakeApi([
      { logs: [log()], next_cursor: "next-page" },
      { logs: [log()], next_cursor: null },
    ]);
    await renderHistory(api);
    expect(logCalls(calls)).toEqual([{ limit: LOGS_PAGE_SIZE }]);
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await act(() => Promise.resolve());
    expect(logCalls(calls)[1]).toEqual({
      limit: LOGS_PAGE_SIZE,
      cursor: "next-page",
    });
    expect(screen.getAllByRole("row")).toHaveLength(3);
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("says so when there are no records", async () => {
    const { api } = fakeApi([{ logs: [], next_cursor: null }]);
    await renderHistory(api);
    expect(screen.getByText("No records yet")).toBeTruthy();
  });
});
