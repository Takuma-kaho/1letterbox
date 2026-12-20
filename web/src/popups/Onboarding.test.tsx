import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { parseScreenResult, type ScreenApiClient } from "../lib/api";
import { createMockScreenApiClient } from "../lib/mock-api";
import { AppProvider } from "../shell/AppContext";
import { GettingStarted, HelpCenter } from "./Onboarding";

afterEach(() => {
  cleanup();
  localStorage.removeItem("1lb:guide:101");
});

it("offers setup once per account and lets the user reopen it", async () => {
  const mock = createMockScreenApiClient();
  const api: ScreenApiClient = {
    async call(operation, input) {
      const out = await mock.call(operation, input);
      if (operation !== "get_home_summary" || out.kind !== "result") return out;
      const raw = z.looseObject({ data: z.looseObject({}) }).parse(out.result);
      raw.data.agents = [];
      raw.data.setup = { accountCreatedAt: 101, firstAgent: true };
      const result = parseScreenResult(operation, raw);
      if (!result) throw Error("Invalid summary");
      return { kind: "result", result };
    },
  };
  const onClose = vi.fn(),
    onRegister = vi.fn();
  const view = (requested: boolean) => (
    <AppProvider api={api} locale="en" navigate={vi.fn()}>
      <GettingStarted
        visible
        requested={requested}
        onClose={onClose}
        onHelp={vi.fn()}
        onRegister={onRegister}
      />
    </AppProvider>
  );
  const { rerender } = render(view(false));
  fireEvent.click(await screen.findByText("Continue later"));
  expect(onClose).toHaveBeenCalledOnce();
  rerender(view(false));
  expect(screen.queryByRole("dialog")).toBeNull();
  rerender(view(true));
  fireEvent.click(await screen.findByText("Choose an app"));
  expect(onRegister).toHaveBeenCalledOnce();
});

it("resumes with an existing mailbox without issuing another address or sending mail", async () => {
  const api = createMockScreenApiClient();
  const spy = vi.spyOn(api, "call");
  render(
    <AppProvider api={api} navigate={vi.fn()} locale="en">
      <GettingStarted
        visible
        requested
        onClose={vi.fn()}
        onHelp={vi.fn()}
        onRegister={vi.fn()}
      />
    </AppProvider>,
  );
  await waitFor(() =>
    expect(spy.mock.calls.some(([op]) => op === "list_all_mails")).toBe(true),
  );
  expect(
    spy.mock.calls.every(([op]) =>
      ["get_home_summary", "list_addresses", "list_all_mails"].includes(op),
    ),
  ).toBe(true);
});

it("finds Gmail help and opens the connection settings", () => {
  const navigate = vi.fn();
  render(
    <AppProvider
      api={createMockScreenApiClient()}
      navigate={navigate}
      locale="en"
    >
      <HelpCenter
        connection={false}
        onClose={vi.fn()}
        onStart={vi.fn()}
        onRegister={vi.fn()}
      />
    </AppProvider>,
  );
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: "gmail" },
  });
  fireEvent.click(screen.getByText("Gmail forwarding and sending"));
  fireEvent.click(screen.getByText("Open integrations"));
  expect(navigate).toHaveBeenCalledWith("/settings?tab=connections");
});
