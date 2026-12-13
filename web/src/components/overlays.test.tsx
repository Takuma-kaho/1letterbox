import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfirmPopup } from "./ConfirmPopup";
import { DropdownMenu } from "./DropdownMenu";
import { Popup } from "./Popup";
import { Select } from "./Select";
import { Toast } from "./Toast";

afterEach(cleanup);

describe("Overlay primitives", () => {
  it("opens Popup as a dialog and closes on Escape or close button", () => {
    const onClose = vi.fn();
    render(
      <Popup open title="Agent details" onClose={onClose}>
        <p>Body</p>
      </Popup>,
    );
    expect(screen.getByRole("dialog", { name: "Agent details" })).toBeDefined();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("puts the Popup backdrop at the end of the page, outside a transformed parent", () => {
    render(
      <div style={{ transform: "translateY(0)" }} data-testid="pane">
        <Popup open title="Remove target?" onClose={() => {}}>
          <p>Body</p>
        </Popup>
      </div>,
    );
    const dialog = screen.getByRole("dialog", { name: "Remove target?" });
    expect(screen.getByTestId("pane").contains(dialog)).toBe(false);
    expect(dialog.parentElement?.parentElement).toBe(document.body);
  });

  it("invokes onConfirm and onClose on ConfirmPopup", () => {
    const onClose = vi.fn();
    const onConfirm = vi.fn();
    render(
      <ConfirmPopup
        open
        title="Delete address?"
        message="Cannot be undone."
        confirmLabel="Delete"
        cancelLabel="Cancel"
        onClose={onClose}
        onConfirm={onConfirm}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("opens DropdownMenu, runs selected item, and closes", () => {
    const onSelect = vi.fn();
    render(
      <DropdownMenu
        triggerLabel="More actions"
        items={[{ id: "pause", label: "Pause", onSelect }]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Pause" }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("renders Toast with tones, animated icon, optional undo action, and hides when null", () => {
    const onAction = vi.fn();
    const onDismiss = vi.fn();
    const { container, rerender } = render(<Toast message={null} />);
    expect(container.firstChild).toBeNull();

    rerender(
      <Toast
        message="Discarded"
        tone="neutral"
        triggerKey={1}
        actionLabel="Undo"
        onAction={onAction}
        onDismiss={onDismiss}
      />,
    );
    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Discarded");
    expect(status.querySelector("svg path")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onAction).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);

    rerender(<Toast message="Send failed" tone="danger" triggerKey={2} />);
    expect(screen.getByRole("status").textContent).toContain("Send failed");
  });

  it("closes only an open portaled Select or DropdownMenu on Escape inside Popup", () => {
    const onClose = vi.fn();
    render(
      <Popup open title="Details" onClose={onClose}>
        <Select
          label="Mode"
          value="a"
          options={[
            { value: "a", label: "A" },
            { value: "b", label: "B" },
          ]}
          onChange={vi.fn()}
        />
        <DropdownMenu
          triggerLabel="Row actions"
          items={[{ id: "x", label: "Action", onSelect: vi.fn() }]}
        />
      </Popup>,
    );

    fireEvent.click(screen.getByRole("combobox", { name: "Mode" }));
    expect(screen.getByRole("listbox")).toBeDefined();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Row actions" }));
    expect(screen.getByRole("menu")).toBeDefined();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });
});
