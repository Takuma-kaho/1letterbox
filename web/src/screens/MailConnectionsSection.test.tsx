import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { systemClock } from "../../../src/shared/clock";
import { AddressId, MailConnectionId, newId } from "../../../src/shared/ids";
import type { ScreenMailConnection } from "../../../src/shared/screen-api";
import { parseScreenResult, type ScreenApiClient } from "../lib/api";
import { AppProvider } from "../shell/AppContext";
import {
  CONFIRM_POLL_MS,
  CONFIRM_TIMEOUT_MS,
  MailConnectionsSection,
} from "./MailConnectionsSection";
import { SettingsScreen } from "./SettingsScreen";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});

const FORWARD = "abcdefghijklmnopqrstuvwx@agent.example.com";

/** A screen API that keeps connections in memory, so tests can change them. */
function fakeApi(limit: number | null = null) {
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
          data: {
            limit,
            connections: state.connections.map((c) => ({ ...c })),
          },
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
          confirm_link: null,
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

/** A connected personal address, with sending as given. */
function connected(
  sending: Pick<ScreenMailConnection, "send_status" | "send_account">,
): ScreenMailConnection {
  return {
    connection_id: newId(MailConnectionId),
    address_id: newId(AddressId),
    address: "someone@personal.example",
    mail_service: "gmail",
    forward_address: FORWARD,
    status: "connected",
    confirm_code: null,
    confirm_link: null,
    last_received_at: new Date(systemClock.now()).toISOString(),
    created_at: "2026-12-01T00:00:00.000Z",
    ...sending,
  };
}

/** The section alone, with the Google sign-in replaced by a spy. */
function renderSection(api: ScreenApiClient) {
  const onStartSending = vi.fn<(addressId: string) => void>();
  render(
    <AppProvider api={api} navigate={vi.fn()} locale="en">
      <MailConnectionsSection onStartSending={onStartSending} />
    </AppProvider>,
  );
  return onStartSending;
}

async function connectAddress() {
  fireEvent.click(
    await screen.findByRole("button", { name: "Add Gmail account" }),
  );
  fireEvent.change(screen.getByLabelText("Gmail address"), {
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

  it("shows Gmail's confirm link as a button that opens it in a new tab", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const { api, state } = fakeApi();
    renderConnections(api);
    await connectAddress();
    const connection = state.connections[0];
    if (connection === undefined) throw new Error("No connection.");
    connection.confirm_link = "https://mail.google.com/mail/vf-%5Babc%5D-xyz";
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CONFIRM_POLL_MS);
    });
    expect(
      await screen.findByText(
        "A confirmation mail arrived from Gmail. Open it with the button and confirm.",
      ),
    ).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Confirm in Gmail" }));
    expect(open).toHaveBeenCalledWith(
      "https://mail.google.com/mail/vf-%5Babc%5D-xyz",
      "_blank",
      "noopener,noreferrer",
    );
    open.mockRestore();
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
      confirm_link: null,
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

  it("goes to the Google sign-in to connect sending", async () => {
    const { api, state } = fakeApi();
    const c = connected({ send_status: "not_connected", send_account: null });
    state.connections.push(c);
    const onStartSending = renderSection(api);
    fireEvent.click(
      await screen.findByRole("radio", { name: "Gmail Sending" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Connect sending" }),
    );
    expect(onStartSending).toHaveBeenCalledWith(c.address_id);
  });

  it("shows the connected account and disconnects sending", async () => {
    const { api, state, calls } = fakeApi();
    const c = connected({
      send_status: "connected",
      send_account: "someone@personal.example",
    });
    state.connections.push(c);
    renderSection(api);
    fireEvent.click(
      await screen.findByRole("radio", { name: "Gmail Sending" }),
    );
    expect(await screen.findByText("someone@personal.example")).toBeDefined();
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Disconnect sending" }),
      );
      await Promise.resolve();
    });
    expect(calls).toContainEqual({
      operation: "disconnect_sending",
      input: { address_id: c.address_id },
    });
  });

  it("warns when sending has expired and offers to reconnect", async () => {
    const { api, state } = fakeApi();
    const c = connected({
      send_status: "expired",
      send_account: "someone@personal.example",
    });
    state.connections.push(c);
    const onStartSending = renderSection(api);
    expect(
      await screen.findByText(
        "Mail cannot be sent from someone@personal.example. Reconnect it.",
      ),
    ).toBeDefined();
    const [reconnect] = screen.getAllByRole("button", { name: "Reconnect" });
    fireEvent.click(reconnect!);
    expect(onStartSending).toHaveBeenCalledWith(c.address_id);
  });

  it("shows E04 after signing in with another account, then clears the address bar", async () => {
    const { api, state } = fakeApi();
    const c = connected({ send_status: "not_connected", send_account: null });
    state.connections.push(c);
    window.history.replaceState(
      null,
      "",
      `/settings?tab=connections&send=E04&address_id=${c.address_id}`,
    );
    renderSection(api);
    expect(
      await screen.findByText(
        "The connected account is not someone@personal.example. Connect with the someone@personal.example account.",
      ),
    ).toBeDefined();
    expect(window.location.search).toBe("?tab=connections");
  });

  it("shows E05 when sending was not allowed", async () => {
    const { api } = fakeApi();
    window.history.replaceState(null, "", "/settings?tab=connections&send=E05");
    renderSection(api);
    expect(
      await screen.findByText(
        "Permission to send mail was not given. Connect again and tick the permission to send.",
      ),
    ).toBeDefined();
  });
});

it("keeps the Gmail add button at the Free limit without starting another connection", async () => {
  const { state, api, calls } = fakeApi(1);
  state.connections.push(
    connected({ send_status: "not_connected", send_account: null }),
  );
  renderConnections(api);
  fireEvent.click(
    await screen.findByRole("button", { name: "Add Gmail account" }),
  );
  expect(screen.getByRole("button", { name: "View plan" })).toBeDefined();
  expect(screen.queryByLabelText("Gmail address")).toBeNull();
  expect(calls.some((c) => c.operation === "connect_mail")).toBe(false);
});
it("opens the Gmail form alongside a connected account and rejects duplicates", async () => {
  const { state, api, calls } = fakeApi();
  state.connections.push(
    connected({ send_status: "not_connected", send_account: null }),
  );
  renderConnections(api);
  await connectAddress();
  expect(
    screen.getByText("This Gmail account is already listed."),
  ).toBeDefined();
  expect(calls.some((c) => c.operation === "connect_mail")).toBe(false);
  fireEvent.change(screen.getByLabelText("Gmail address"), {
    target: { value: "another@example.org" },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await Promise.resolve();
  });
  expect(calls).toContainEqual({
    operation: "connect_mail",
    input: { address: "another@example.org" },
  });
});
