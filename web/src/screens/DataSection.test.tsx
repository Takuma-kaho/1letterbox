import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  parseScreenResult,
  type ExportFileOutcome,
  type ScreenApiClient,
} from "../lib/api";
import { AppProvider } from "../shell/AppContext";
import { DataSection } from "./DataSection";

afterEach(() => {
  cleanup();
});

/** A screen API that keeps the calls and gives a small export file. */
function fakeApi() {
  const calls: { operation: string; input: unknown }[] = [];
  const api: ScreenApiClient = {
    call(operation, input) {
      calls.push({ operation, input });
      const result = parseScreenResult(operation, {
        status: "ok",
        message_id: "I05",
        ...(operation === "get_home_summary"
          ? {
              message_id: "A23",
              data: {
                pending_approval_count: 0,
                quarantined_count: 0,
                warnings: [],
                approvals: [],
                agents: [],
                locale: "en",
                retention_days: 90,
              },
            }
          : {}),
      });
      return Promise.resolve(
        result === null
          ? { kind: "network_error", message_id: "E02" }
          : { kind: "result", result },
      );
    },
    exportData(input): Promise<ExportFileOutcome> {
      calls.push({ operation: "export_data", input });
      return Promise.resolve({
        kind: "file",
        blob: new Blob(["zip"]),
        name: "1letterbox-export-2026-12-06.zip",
      });
    },
  };
  return { api, calls };
}

async function renderData(api: ScreenApiClient) {
  const onSave = vi.fn();
  const onDeleted = vi.fn();
  render(
    <AppProvider api={api} navigate={vi.fn()} pollIntervalMs={0}>
      <DataSection onSave={onSave} onDeleted={onDeleted} />
    </AppProvider>,
  );
  await act(() => Promise.resolve());
  return { onSave, onDeleted };
}

function typePasswords(first: string, second: string) {
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: first },
  });
  fireEvent.change(screen.getByLabelText("Password again"), {
    target: { value: second },
  });
}

async function submitExport() {
  fireEvent.click(screen.getByRole("button", { name: "Export" }));
  await act(() => Promise.resolve());
}

describe("DataSection", () => {
  it("exports with a password typed twice, and saves the file", async () => {
    const { api, calls } = fakeApi();
    const { onSave } = await renderData(api);
    typePasswords("a long enough password", "a long enough password");
    await submitExport();
    expect(calls.find((c) => c.operation === "export_data")?.input).toEqual({
      password: "a long enough password",
    });
    expect(onSave).toHaveBeenCalledWith(
      expect.any(Blob),
      "1letterbox-export-2026-12-06.zip",
    );
  });

  it("does not export with a short password or two that differ", async () => {
    const { api, calls } = fakeApi();
    await renderData(api);
    typePasswords("short", "short");
    await submitExport();
    expect(screen.getByText("Use at least 12 characters.")).toBeTruthy();
    typePasswords("a long enough password", "a different password");
    await submitExport();
    expect(screen.getByText("The two passwords do not match.")).toBeTruthy();
    expect(calls.some((c) => c.operation === "export_data")).toBe(false);
  });

  it("deletes everything only after the warning, then leaves for the login page", async () => {
    const { api, calls } = fakeApi();
    const { onDeleted } = await renderData(api);
    fireEvent.click(screen.getByRole("button", { name: "Delete all data" }));
    expect(
      screen.getByText(
        "All data will be deleted and cannot be brought back. We recommend exporting it first. Delete everything?",
      ),
    ).toBeTruthy();
    expect(calls.some((c) => c.operation === "delete_all_data")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await act(() => Promise.resolve());
    expect(calls.some((c) => c.operation === "delete_all_data")).toBe(true);
    expect(onDeleted).toHaveBeenCalledOnce();
  });
});
