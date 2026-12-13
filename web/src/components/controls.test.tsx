import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Button } from "./Button";
import { Text } from "./Text";

afterEach(cleanup);

describe("Text and Button primitives", () => {
  it("renders Text with semantic default elements", () => {
    render(
      <div>
        <Text variant="pageTitle">Home</Text>
        <Text variant="sectionTitle">Agents</Text>
        <Text variant="caption" mono>
          2026-12-04
        </Text>
      </div>,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "Home" }),
    ).toBeDefined();
    expect(
      screen.getByRole("heading", { level: 2, name: "Agents" }),
    ).toBeDefined();
    expect(screen.getByText("2026-12-04")).toBeDefined();
  });

  it("handles Button clicks and disables while loading", () => {
    const onClick = vi.fn();
    const { rerender } = render(
      <Button variant="primary" onClick={onClick}>
        Approve
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Approve" });
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);

    rerender(
      <Button variant="primary" isLoading onClick={onClick}>
        Approve
      </Button>,
    );
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.hasAttribute("disabled")).toBe(true);
  });
});
