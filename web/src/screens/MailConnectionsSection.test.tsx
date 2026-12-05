import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AddressId, MailConnectionId, newId } from "../../../src/shared/ids";
import type { ScreenMailConnection } from "../../../src/shared/screen-api";
import { parseScreenResult, type ScreenApiClient } from "../lib/api";
import { AppProvider } from "../shell/AppContext";
import { CONFIRM_POLL_MS, CONFIRM_TIMEOUT_MS } from "./MailConnectionsSection";
import { SettingsScreen } from "./SettingsScreen";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const FORWARD = "abcdefghijklmnopqrstuvwx@agent.example.com";

/** A screen API that keeps connections in memory, so tests can change them. */
function fakeApi() {
  const state: { connections: ScreenMailConnection[] } = { connections: [] };
  const calls: { operation: string; input: unknown }[] = [];
  const api: ScreenApiClient = {
    call(operation, input) {
      calls.push({ operation, input });
      let raw: unknown;
      if (operation === "list_mail_connections") {
        raw = {
          status: "ok",
          message_id: "I05",
          data: { connections: state.connections.map((c) => ({ ...c })) },
        };
      } else if (operation === "connect_mail") {
        const c: ScreenMailConnection = {
          connection_id: newId(MailConnectionId),
          address_id: newId(AddressId),
          address: "someone@personal.example",
          mail_service: "gmail",
          forward_address: FORWARD,
          status: "waiting_confirm",
          confirm_code: null,
          last_received_at: null,
          send_status: "not_connected",
          send_account: null,
          created_at: "2026-12-05T00:00:00.000Z",
        };
        state.connections.push(c);
        raw = {
          status: "ok",
          message_id: "I10",
          data: {
            connection_id: c.connection_id,
            address_id: c.address_id,
            forward_address: c.forward_address,
            status: c.status,
          },
        };
      } else {
        raw = { status: "ok", message_id: "I05" };
      }
      const result = parseScreenResult(operation, raw);
      return Promise.resolve(
        result === null
          ? { kind: "network_error", message_id: "E02" }
          : { kind: "result", result },
      );
    },
  };
  return { api, state, calls };
}

function renderConnections(api: ScreenApiClient) {
  render(
    <AppProvider api={api} navigate={vi.fn()} locale="en">
      <SettingsScreen tab="connections" />
    </AppProvider>,
  );
}

async function connectAddress() {
  fireEvent.change(screen.getByLabelText("Personal address"), {
    target: { value: "someone@personal.example" },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await Promise.resolve();
  });
}

describe("MailConnectionsSection", () => {
  it("walks through the steps: forward address, confirmation code, then connected", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { api, state } = fakeApi();
    renderConnections(api);
    expect(await screen.findByText("No mail is connected yet")).toBeDefined();

    await connectAddress();
    expect(await screen.findByText(FORWARD)).toBeDefined();
    expect(
      screen.getByText("Add this address as a forwarding address in Gmail."),
    ).toBeDefined();

    const connection = state.connections[0];
    if (connection === undefined) throw new Error("No connection.");
    connection.confirm_code = "123456789";
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CONFIRM_POLL_MS);
    });
    expect(
      await screen.findByText(
        "Your Gmail confirmation code is 123456789. Enter it in Gmail.",
      ),
    ).toBeDefined();

    connection.status = "connected";
    connection.confirm_code = null;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CONFIRM_POLL_MS);
    });
    expect(
      await screen.findByText(
        "Mail that Gmail marks as spam is not forwarded.",
      ),
    ).toBeDefined();
    expect(screen.queryByText(FORWARD)).toBeNull();
  });

  it("tells the user when no confirmation mail arrives within 15 minutes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { api } = fakeApi();
    renderConnections(api);
    await screen.findByText("No mail is connected yet");
    await connectAddress();
    await screen.findByText(FORWARD);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(CONFIRM_TIMEOUT_MS + CONFIRM_POLL_MS);
    });
    expect(
      await screen.findByText(
        "No confirmation mail has arrived from Gmail. Check the forwarding address.",
      ),
    ).toBeDefined();
  });

  it("asks before disconnecting and then disconnects", async () => {
    const { api, state, calls } = fakeApi();
    state.connections.push({
      connection_id: newId(MailConnectionId),
      address_id: newId(AddressId),
      address: "someone@personal.example",
      mail_service: "gmail",
      forward_address: FORWARD,
      status: "connected",
      confirm_code: null,
      last_received_at: "2026-12-05T00:00:00.000Z",
      send_status: "not_connected",
      send_account: null,
      created_at: "2026-12-01T00:00:00.000Z",
    });
    renderConnections(api);
    fireEvent.click(await screen.findByRole("button", { name: "Disconnect" }));
    expect(
      screen.getByText(/also stop forwarding in Gmail\. Disconnect\?/),
    ).toBeDefined();
    const buttons = screen.getAllByRole("button", { name: "Disconnect" });
    await act(async () => {
      fireEvent.click(buttons[buttons.length - 1] ?? buttons[0]!);
      await Promise.resolve();
    });
    expect(calls.some((c) => c.operation === "disconnect_mail")).toBe(true);
  });
});
