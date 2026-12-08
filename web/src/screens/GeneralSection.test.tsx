import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionId, newId } from "../../../src/shared/ids";
import { SCREEN_API } from "../../../src/shared/screen-api";
import { parseScreenResult, type ScreenApiClient } from "../lib/api";
import { AppProvider } from "../shell/AppContext";
import { GeneralSection } from "./GeneralSection";

afterEach(() => {
  cleanup();
});

const CURRENT = newId(SessionId);
const OTHER = newId(SessionId);

/** A screen API with settings in memory, keeping the calls. */
function fakeApi(
  updateAvailable: {
    latest_version: string;
    release_url: string;
  } | null = null,
) {
  const state: { locale: "en" | "ja"; retention_days: number | null } = {
    locale: "en",
    retention_days: 90,
  };
  const calls: { operation: string; input: unknown }[] = [];
  const api: ScreenApiClient = {
    call(operation, input) {
      calls.push({ operation, input });
      let raw: unknown = { status: "ok", message_id: "I05" };
      if (operation === "get_home_summary")
        raw = {
          status: "ok",
          message_id: "A23",
          data: {
            pending_approval_count: 0,
            quarantined_count: 0,
            warnings: [],
            approvals: [],
            agents: [],
            locale: state.locale,
            retention_days: state.retention_days,
            app_version: "1.0.0",
            update_available: updateAvailable,
          },
        };
      if (operation === "list_sessions")
        raw = {
          status: "ok",
          message_id: "I05",
          data: {
            sessions: [
              {
                session_id: CURRENT,
                device_name:
                  "Mozilla/5.0 (Macintosh) Chrome/131.0 Safari/537.36",
                last_used_at: "2026-12-06T00:00:00.000Z",
                current: true,
              },
              {
                session_id: OTHER,
                device_name: "Mozilla/5.0 (iPhone) Version/18.1 Safari/604.1",
                last_used_at: "2026-12-03T00:00:00.000Z",
                current: false,
              },
            ],
          },
        };
      if (operation === "change_locale") state.locale = "ja";
      if (operation === "change_retention") {
        const { days } = SCREEN_API.change_retention.input.parse(input);
        state.retention_days = days === "forever" ? null : days;
      }
      const result = parseScreenResult(operation, raw);
      return Promise.resolve(
        result === null
          ? { kind: "network_error", message_id: "E02" }
          : { kind: "result", result },
      );
    },
  };
  return { api, calls, state };
}

async function renderGeneral(api: ScreenApiClient) {
  const onSignedOut = vi.fn();
  render(
    <AppProvider api={api} navigate={vi.fn()} pollIntervalMs={0}>
      <GeneralSection onSignedOut={onSignedOut} />
    </AppProvider>,
  );
  await act(() => Promise.resolve());
  return onSignedOut;
}

async function choose(comboName: string, option: string) {
  fireEvent.click(screen.getByRole("combobox", { name: comboName }));
  fireEvent.click(screen.getByRole("option", { name: option }));
  await act(() => Promise.resolve());
}

function opsOf(calls: { operation: string }[]) {
  return calls.map((c) => c.operation);
}

describe("GeneralSection", () => {
  it("offers the nine languages, each named in its own language", async () => {
    const { api } = fakeApi();
    await renderGeneral(api);
    fireEvent.click(screen.getByRole("combobox", { name: "Language" }));
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "日本語",
      "English",
      "简体中文",
      "繁體中文",
      "한국어",
      "Español",
      "Português",
      "Français",
      "Deutsch",
    ]);
  });

  it("switches the screen's language once it is saved", async () => {
    const { api, calls } = fakeApi();
    await renderGeneral(api);
    await choose("Language", "日本語");
    expect(opsOf(calls)).toContain("change_locale");
    expect(screen.getByRole("heading", { name: "言語" })).toBeTruthy();
  });

  it("asks first when the keep period gets shorter, and saves only on yes", async () => {
    const { api, calls } = fakeApi();
    await renderGeneral(api);
    await choose("Keep mail for", "7 days");
    expect(opsOf(calls)).not.toContain("change_retention");
    expect(
      screen.getByText(
        "Mail older than the new period is deleted right away. Change it?",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    await act(() => Promise.resolve());
    expect(
      calls.find((c) => c.operation === "change_retention")?.input,
    ).toMatchObject({
      days: 7,
    });
  });

  it("saves a longer keep period without asking", async () => {
    const { api, calls } = fakeApi();
    await renderGeneral(api);
    await choose("Keep mail for", "Forever");
    expect(
      calls.find((c) => c.operation === "change_retention")?.input,
    ).toMatchObject({
      days: "forever",
    });
  });

  it("lists logins by browser and system, and goes to the login page after signing this one out", async () => {
    const { api, calls } = fakeApi();
    const onSignedOut = await renderGeneral(api);
    expect(screen.getByText("Chrome · Mac")).toBeTruthy();
    expect(screen.getByText("Safari · iPhone")).toBeTruthy();
    const [current, other] = screen.getAllByRole("button", {
      name: "Sign out",
    });
    if (current === undefined || other === undefined)
      throw new Error("Expected two logins.");
    fireEvent.click(other);
    await act(() => Promise.resolve());
    expect(onSignedOut).not.toHaveBeenCalled();
    fireEvent.click(current);
    await act(() => Promise.resolve());
    expect(onSignedOut).toHaveBeenCalledOnce();
    expect(
      calls.filter((c) => c.operation === "revoke_session").map((c) => c.input),
    ).toEqual([{ session_id: OTHER }, { session_id: CURRENT }]);
  });

  it("shows the current version as up to date and displays I07 with update steps when a newer release exists", async () => {
    const upToDate = fakeApi(null);
    await renderGeneral(upToDate.api);
    expect(screen.getByText("v1.0.0")).toBeTruthy();
    expect(screen.getByText("Up to date")).toBeTruthy();
    expect(screen.queryByText("A new version is available.")).toBeNull();

    cleanup();

    const outdated = fakeApi({
      latest_version: "1.2.0",
      release_url:
        "https://github.com/Takuma-kaho/1letterbox/releases/tag/v1.2.0",
    });
    await renderGeneral(outdated.api);
    expect(screen.getByText("v1.2.0")).toBeTruthy();
    expect(screen.getByText("A new version is available.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "How to update" }));
    expect(screen.getByText(/Sync with upstream/)).toBeTruthy();
    const releaseLink = screen.getByRole("link", {
      name: "View release notes",
    });
    expect(releaseLink.getAttribute("href")).toBe(
      "https://github.com/Takuma-kaho/1letterbox/releases/tag/v1.2.0",
    );
  });
});
