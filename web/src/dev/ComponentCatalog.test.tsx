import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ComponentCatalog } from "./ComponentCatalog";

afterEach(cleanup);

describe("ComponentCatalog", () => {
  it("renders all primitive sections and supports interactive overlays", () => {
    render(<ComponentCatalog />);
    expect(
      screen.getByRole("heading", { name: "UI Component Catalog (Dev Only)" }),
    ).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Open md popup" }));
    expect(
      screen.getByRole("dialog", { name: "Sample popup (md)" }),
    ).toBeDefined();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show Toast" }));
    expect(screen.getByRole("status").textContent).toContain("Discarded");
  });
});
