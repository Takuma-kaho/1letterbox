import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ScreenApiClient } from "../lib/api";
import { createMockScreenApiClient } from "../lib/mock-api";
import { AppProvider } from "../shell/AppContext";
import { AgentDetailPopup } from "./AgentDetailPopup";

afterEach(cleanup);

const FIXED_CLOCK = { now: () => 1_796_350_000_000 };
const AGENT = "agt_0000000000000001";
const PERSONAL = "someone@personal.example";

/** The mock API with one connected personal address, recording each call. */
async function apiWithPersonal() {
  const mock = createMockScreenApiClient(FIXED_CLOCK);
  await mock.call("connect_mail", { address: PERSONAL, mail_service: "gmail" });
  const calls: string[] = [];
  const api: ScreenApiClient = {
    call(operation, input) {
      calls.push(operation);
      return mock.call(operation, input);
    },
  };
  return { api, calls };
}

async function click(element: HTMLElement) {
  await act(async () => {
    fireEvent.click(element);
    await Promise.resolve();
  });
}

describe("PersonalSendingSection", () => {
  it("asks C11 before allowing, then C12 before widening the range", async () => {
    const { api, calls } = await apiWithPersonal();
    render(
      <AppProvider api={api} navigate={vi.fn()} locale="en">
        <AgentDetailPopup
          agentId={AGENT}
          initialTab="sending"
          onClose={vi.fn()}
        />
      </AppProvider>,
    );

    await click(await screen.findByRole("switch", { name: PERSONAL }));
    expect(
      screen.getByText(
        /will be able to send mail from someone@personal\.example in your name/,
      ),
    ).toBeDefined();
    await click(screen.getByRole("button", { name: "Allow" }));
    expect(calls).toContain("allow_personal_sender");
    expect(
      await screen.findByText("No range yet (every send needs approval)."),
    ).toBeDefined();

    // The personal range has its own recipient field, after the switch.
    const [personalField] = screen.getAllByLabelText(
      "Recipient (email or @domain)",
    );
    fireEvent.change(personalField!, { target: { value: "@friend.example" } });
    const [personalAdd] = screen.getAllByRole("button", { name: "Add" });
    await click(personalAdd!);
    expect(
      screen.getByText(/to this recipient from someone@personal\.example/),
    ).toBeDefined();
    await click(screen.getByRole("button", { name: "Widen" }));
    expect(calls).toContain("add_personal_send_rule");
    expect(await screen.findByText("@friend.example")).toBeDefined();

    // Turning it off stops it at once, with no question.
    await click(screen.getByRole("switch", { name: PERSONAL }));
    expect(calls.filter((c) => c === "change_agent_permission")).toHaveLength(
      1,
    );
    expect(screen.queryByText("@friend.example")).toBeNull();
  });
});
