import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Input } from "./Input";
import { Select } from "./Select";
import { Switch } from "./Switch";

afterEach(cleanup);

describe("Form control primitives", () => {
  it("associates Input labels and error alerts", () => {
    const onChange = vi.fn();
    render(
      <Input
        label="Agent name"
        value=""
        onChange={onChange}
        error="Name is required"
      />,
    );
    const input = screen.getByLabelText("Agent name");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("alert").textContent).toBe("Name is required");

    fireEvent.change(input, { target: { value: "Muse" } });
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("renders custom downward Select listbox and fires onChange", () => {
    const onChange = vi.fn();
    render(
      <Select
        label="Kind"
        value="notice"
        options={[
          { value: "notice", label: "Notice" },
          { value: "promo", label: "Promo" },
        ]}
        onChange={onChange}
      />,
    );
    const trigger = screen.getByRole("combobox", { name: "Kind" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByRole("option", { name: "Promo" }));
    expect(onChange).toHaveBeenCalledWith("promo");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });

  it("toggles Switch with aria-checked", () => {
    const onChange = vi.fn();
    render(
      <Switch label="Show auth mails" checked={false} onChange={onChange} />,
    );
    const toggle = screen.getByRole("switch", { name: "Show auth mails" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    expect(onChange).toHaveBeenCalledWith(true);
  });
});
