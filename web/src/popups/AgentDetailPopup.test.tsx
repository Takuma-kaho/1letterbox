import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockScreenApiClient } from "../lib/mock-api";
import { AppProvider } from "../shell/AppContext";
import { AgentDetailPopup } from "./AgentDetailPopup";

afterEach(cleanup);

const FIXED_CLOCK = { now: () => 1_796_350_000_000 };

async function click(element: HTMLElement) {
  await act(async () => {
    fireEvent.click(element);
    await Promise.resolve();
  });
}

describe("AgentDetailPopup", () => {
  it("supports inline rename, custom avatar picker, per-address service editing, read access, sending, safety, and connection views", async () => {
    const navigate = vi.fn();
    const onClose = vi.fn();
    const api = createMockScreenApiClient(FIXED_CLOCK);

    render(
      <AppProvider api={api} navigate={navigate} locale="en">
        <AgentDetailPopup agentId="agt_0000000000000001" onClose={onClose} />
      </AppProvider>,
    );

    // Defaults to the agent's first address with services & confirm segmented control.
    expect(
      await screen.findByText("github-a8f2@agent.example.com"),
    ).toBeDefined();
    expect(screen.getByText("github.com")).toBeDefined();

    // Inline rename in the persistent top Agent Card header.
    await click(screen.getByTitle("Rename agent"));
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Muse-Renamed" },
    });
    await click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Muse-Renamed")).toBeDefined();

    // Open Avatar Picker, choose a built-in provider icon, then emoji + color.
    await click(screen.getByRole("button", { name: "Change icon" }));
    const pickerDialog = screen.getByRole("dialog", { name: "Change icon" });
    await click(within(pickerDialog).getByRole("button", { name: "Cursor" }));
    await click(within(pickerDialog).getByRole("button", { name: "Done" }));
    expect(await screen.findByText("Saved")).toBeDefined();

    await click(screen.getByRole("button", { name: "Change icon" }));
    await click(within(pickerDialog).getByRole("radio", { name: "Emoji" }));
    await click(within(pickerDialog).getByRole("button", { name: "🤖" }));
    await click(within(pickerDialog).getByRole("button", { name: "mint" }));
    await click(within(pickerDialog).getByRole("button", { name: "Done" }));
    expect(await screen.findByText("Saved")).toBeDefined();

    // Add a second service on the same address, then edit and remove it.
    const servicesSection = screen
      .getByRole("heading", { name: "Services & auth codes" })
      .closest("section");
    if (servicesSection === null) throw new Error("expected services section");
    await click(within(servicesSection).getByRole("button", { name: "Add" }));
    fireEvent.change(screen.getByLabelText("Service name"), {
      target: { value: "Stripe" },
    });
    fireEvent.change(screen.getByLabelText("Sender domains (optional)"), {
      target: { value: "stripe.com" },
    });
    await click(within(servicesSection).getByRole("button", { name: "Add" }));
    expect(await screen.findByText("Stripe")).toBeDefined();
    expect(screen.getByText("stripe.com")).toBeDefined();

    // Edit Stripe -> Stripe Billing.
    const editButtons = within(servicesSection).getAllByRole("button", {
      name: "Edit service",
    });
    await click(editButtons[editButtons.length - 1]!);
    fireEvent.change(screen.getByLabelText("Service name"), {
      target: { value: "Stripe Billing" },
    });
    await click(within(servicesSection).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Stripe Billing")).toBeDefined();

    // Toggle auth code confirm mode via sliding segmented control.
    const githubGroup = screen.getByRole("radiogroup", { name: "GitHub" });
    await click(
      within(githubGroup).getByRole("radio", { name: "Always approve" }),
    );
    expect(
      within(githubGroup)
        .getByRole("radio", { name: "Always approve" })
        .getAttribute("aria-checked"),
    ).toBe("true");

    // Per-address read access: switch to Filtered and add a sender filter.
    const scopeGroup = screen.getByRole("radiogroup", { name: "Read scope" });
    await click(within(scopeGroup).getByRole("radio", { name: "Filtered" }));
    await click(screen.getByRole("button", { name: "Add filter" }));
    fireEvent.change(screen.getByLabelText("Sender"), {
      target: { value: "alerts@example.com" },
    });
    const readSection = screen
      .getByRole("heading", { name: "Read access" })
      .closest("section");
    if (readSection === null) throw new Error("expected read section");
    await click(within(readSection).getByRole("button", { name: "Add" }));
    expect(await screen.findByText("alerts@example.com")).toBeDefined();

    // Navigate to Sending in the left sidebar and edit auto-approve recipients + daily limit.
    await click(screen.getByRole("button", { name: "Sending" }));
    expect(navigate).toHaveBeenCalledWith(
      "/agents/agt_0000000000000001?tab=sending",
    );
    expect(screen.getByText("@example.com")).toBeDefined();

    await click(screen.getByRole("button", { name: "Add" }));
    fireEvent.change(screen.getByLabelText("Recipient (email or @domain)"), {
      target: { value: "partner@acme.example" },
    });
    await click(screen.getByRole("button", { name: "Add" }));
    expect(await screen.findByText("partner@acme.example")).toBeDefined();

    const limitInput = screen.getByLabelText("Daily send limit (recipients)");
    fireEvent.change(limitInput, { target: { value: "35" } });
    fireEvent.blur(limitInput);
    expect(await screen.findByText("Saved")).toBeDefined();

    // Navigate to Safety & reading: link mode + C09 confirmation for auth_mails.
    await click(screen.getByRole("button", { name: "Safety & reading" }));
    expect(
      screen.getByRole("radiogroup", { name: "Link handling" }),
    ).toBeDefined();
    await click(
      screen.getByRole("switch", { name: "Show verification mails" }),
    );
    expect(screen.getByRole("button", { name: "Show" })).toBeDefined();
    await click(screen.getByRole("button", { name: "Show" }));
    expect(
      (
        await screen.findByRole("switch", {
          name: "Show verification mails",
        })
      ).getAttribute("aria-checked"),
    ).toBe("true");

    // Navigate to Connection view and verify Disconnect action is present.
    await click(screen.getByRole("button", { name: "Connection" }));
    expect(screen.getByRole("button", { name: "Disconnect" })).toBeDefined();
  });

  it("shows the app a login-connected agent came from", async () => {
    const api = createMockScreenApiClient(FIXED_CLOCK);
    render(
      <AppProvider api={api} navigate={vi.fn()} locale="en">
        <AgentDetailPopup
          agentId="agt_0000000000000001"
          initialTab="manage"
          onClose={vi.fn()}
        />
      </AppProvider>,
    );

    expect(await screen.findByText("OAuth (Muse)")).toBeDefined();
    expect(screen.getByText("App").nextElementSibling?.textContent).toBe(
      "Muse",
    );
  });

  it("marks a paused address in the address list too", async () => {
    const api = createMockScreenApiClient(FIXED_CLOCK);
    render(
      <AppProvider api={api} navigate={vi.fn()} locale="en">
        <AgentDetailPopup agentId="agt_0000000000000001" onClose={vi.fn()} />
      </AppProvider>,
    );
    await screen.findByText("github-a8f2@agent.example.com");
    const nav = screen.getByRole("navigation", { name: "Muse-Main" });
    expect(within(nav).queryByText("Paused")).toBeNull();

    await click(screen.getByRole("button", { name: "Pause" }));
    expect(await within(nav).findByText("Paused")).toBeDefined();
  });

  it("pauses the agent from the connection pane, and the same row resumes it", async () => {
    const api = createMockScreenApiClient(FIXED_CLOCK);
    render(
      <AppProvider api={api} navigate={vi.fn()} locale="en">
        <AgentDetailPopup
          agentId="agt_0000000000000001"
          initialTab="manage"
          onClose={vi.fn()}
        />
      </AppProvider>,
    );

    await click(await screen.findByRole("button", { name: "Pause" }));
    // The header shows only the state; the row now offers Resume.
    expect(await screen.findAllByText("Paused")).not.toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();

    // A pause the user made resumes at once, without the reason confirm.
    await click(screen.getByRole("button", { name: "Resume" }));
    expect(await screen.findByRole("button", { name: "Pause" })).toBeDefined();
    expect(screen.queryByRole("dialog", { name: /Resume/ })).toBeNull();
  });

  it("stops sharing at once, and Undo shares the address again", async () => {
    const api = createMockScreenApiClient(FIXED_CLOCK);
    render(
      <AppProvider api={api} navigate={vi.fn()} locale="en">
        <AgentDetailPopup agentId="agt_0000000000000001" onClose={vi.fn()} />
      </AppProvider>,
    );

    expect(
      await screen.findByRole("heading", { name: "Address management" }),
    ).toBeDefined();
    await click(screen.getByRole("button", { name: "Unshare" }));
    expect(await screen.findByText("Stopped sharing")).toBeDefined();
    expect(await screen.findByText("Not shared")).toBeDefined();

    await click(screen.getByRole("button", { name: "Undo" }));
    expect(
      await screen.findByRole("button", { name: "Unshare" }),
    ).toBeDefined();
  });

  it("sets how received files are given, per sender", async () => {
    const api = createMockScreenApiClient(FIXED_CLOCK);
    const call = vi.spyOn(api, "call");
    render(
      <AppProvider api={api} navigate={vi.fn()} locale="en">
        <AgentDetailPopup
          agentId="agt_0000000000000001"
          initialTab="security"
          onClose={vi.fn()}
        />
      </AppProvider>,
    );

    expect(await screen.findByText("Received attachments")).toBeDefined();
    await click(screen.getByRole("button", { name: "Add sender" }));
    fireEvent.change(screen.getByLabelText("Sender (address or @domain)"), {
      target: { value: "not a sender" },
    });
    await click(screen.getByRole("button", { name: "Add" }));
    expect(
      screen.getByText("Enter an email address or @domain."),
    ).toBeDefined();
    fireEvent.change(screen.getByLabelText("Sender (address or @domain)"), {
      target: { value: "@Shop.example" },
    });
    await click(screen.getByRole("button", { name: "Add" }));
    const rule = await screen.findByRole("radiogroup", {
      name: "@shop.example",
    });
    expect(
      within(rule)
        .getByRole("radio", { name: "Give" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    await click(within(rule).getByRole("radio", { name: "Withhold" }));
    await click(screen.getByRole("button", { name: "Remove" }));
    expect(call.mock.calls.map(([op, input]) => [op, input])).toEqual(
      expect.arrayContaining([
        [
          "change_agent_permission",
          {
            agent_id: "agt_0000000000000001",
            item: "attachment",
            action: "set",
            value: { sender: "@shop.example", mode: "withhold" },
          },
        ],
        [
          "change_agent_permission",
          {
            agent_id: "agt_0000000000000001",
            item: "attachment",
            action: "remove",
            value: { sender: "@shop.example" },
          },
        ],
      ]),
    );
  });
});

it("issues a dedicated address with a service and selects it without a separate tab", async () => {
  const api = createMockScreenApiClient(FIXED_CLOCK);
  render(
    <AppProvider api={api} navigate={vi.fn()} locale="en">
      <AgentDetailPopup agentId="agt_0000000000000001" onClose={vi.fn()} />
    </AppProvider>,
  );
  await click(
    await screen.findByRole("button", { name: "Create dedicated address" }),
  );
  const dialog = screen.getByRole("dialog", {
    name: "Create dedicated address",
  });
  fireEvent.change(within(dialog).getByLabelText("Service name (optional)"), {
    target: { value: "Calendar" },
  });
  await click(
    within(dialog).getByRole("button", { name: "Create dedicated address" }),
  );
  const selected = await within(screen.getByRole("navigation")).findByRole(
    "button",
    { name: /Calendar/ },
  );
  expect(selected.getAttribute("aria-current")).toBe("page");
  expect(
    screen.getByRole("heading", { name: "Address management" }),
  ).toBeDefined();
});
