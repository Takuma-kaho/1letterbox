import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("App", () => {
  it("calls the real /api/ops/get_home_summary endpoint by default and renders the shell", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          status: "ok",
          message_id: "A23",
          data: {
            pending_approval_count: 0,
            quarantined_count: 0,
            warnings: [],
            approvals: [],
            agents: [],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    render(<App />);
    expect(
      await screen.findByRole("button", { name: "1LetterBox" }),
    ).toBeDefined();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/ops/get_home_summary",
      expect.objectContaining({
        method: "POST",
        credentials: "same-origin",
      }),
    );
  });
});
