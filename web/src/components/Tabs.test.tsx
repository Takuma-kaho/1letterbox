import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Tabs } from "./Tabs";

afterEach(cleanup);

describe("Tabs", () => {
  it("marks the active tab with aria-selected, renders counts, and calls onChange", () => {
    const onChange = vi.fn();
    render(
      <Tabs
        ariaLabel="Mail tabs"
        activeId="inbox"
        onChange={onChange}
        items={[
          { id: "inbox", label: "Inbox" },
          { id: "quarantine", label: "Quarantine", count: 2 },
        ]}
      />,
    );

    const inbox = screen.getByRole("tab", { name: "Inbox" });
    const quarantine = screen.getByRole("tab", { name: /Quarantine/ });
    expect(inbox.getAttribute("aria-selected")).toBe("true");
    expect(quarantine.getAttribute("aria-selected")).toBe("false");
    expect(quarantine.textContent).toContain("2");

    fireEvent.click(quarantine);
    expect(onChange).toHaveBeenCalledWith("quarantine");
  });
});
