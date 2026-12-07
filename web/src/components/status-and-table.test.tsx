import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentAvatar } from "./AgentAvatar";
import { CountBadge } from "./CountBadge";
import { EmptyState } from "./EmptyState";
import { ErrorMessage } from "./ErrorMessage";
import { StatusTag } from "./StatusTag";
import { Table } from "./Table";
import { WarningBanner } from "./WarningBanner";

afterEach(cleanup);

describe("Status, feedback, and table primitives", () => {
  it("hides CountBadge when count is zero or negative and shows positive counts", () => {
    const { container, rerender } = render(<CountBadge count={0} />);
    expect(container.firstChild).toBeNull();

    rerender(<CountBadge count={3} />);
    expect(screen.getByText("3")).toBeDefined();
  });

  it("renders StatusTag with icon and label, plus alert banners and empty state", () => {
    render(
      <div>
        <StatusTag icon={<span>!</span>} label="Quarantined" tone="warning" />
        <StatusTag icon={<span>●</span>} label="Active" tone="success" pill />
        <WarningBanner message="W05 warning" emphasis="strong" />
        <ErrorMessage message="E02 network error" />
        <EmptyState title="Nothing here" description="Check back later" />
      </div>,
    );
    expect(screen.getByText("Quarantined")).toBeDefined();
    expect(screen.getByText("Active")).toBeDefined();
    expect(screen.getAllByRole("alert")).toHaveLength(2);
    expect(screen.getByText("Nothing here")).toBeDefined();
  });

  it("renders AgentAvatar provider glyphs and fallback initials", () => {
    const { container } = render(
      <div>
        <AgentAvatar name="Muse-Main" />
        <AgentAvatar name="Claude Code" />
        <AgentAvatar name="Codex CLI" size="md" />
        <AgentAvatar name="Grok Bot" />
        <AgentAvatar name="Acme Assistant" />
      </div>,
    );
    expect(screen.getByText("CC")).toBeDefined();
    expect(screen.getByText("AA")).toBeDefined();
    expect(container.querySelectorAll("svg")).toHaveLength(3);
  });

  it("renders Table rows and invokes onRowClick", () => {
    const onRowClick = vi.fn();
    const rows = [{ id: "1", name: "GitHub" }];
    render(
      <Table
        columns={[{ key: "name", label: "Service" }]}
        rows={rows}
        rowKey={(row) => row.id}
        renderCell={(row) => row.name}
        onRowClick={onRowClick}
      />,
    );
    fireEvent.click(screen.getByText("GitHub"));
    expect(onRowClick).toHaveBeenCalledWith(rows[0]);
  });
});
