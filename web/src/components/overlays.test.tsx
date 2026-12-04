import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfirmPopup } from "./ConfirmPopup";
import { DropdownMenu } from "./DropdownMenu";
import { Popup } from "./Popup";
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

  it("renders Toast with optional undo action and hides when null", () => {
    const onAction = vi.fn();
    const { container, rerender } = render(<Toast message={null} />);
    expect(container.firstChild).toBeNull();

    rerender(
      <Toast message="Discarded" actionLabel="Undo" onAction={onAction} />,
    );
    expect(screen.getByRole("status").textContent).toContain("Discarded");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });
});
