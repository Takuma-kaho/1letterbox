import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionId, newId } from "../../../src/shared/ids";
import { SCREEN_API } from "../../../src/shared/screen-api";
import { parseScreenResult, type ScreenApiClient } from "../lib/api";
import { AppProvider } from "../shell/AppContext";
import { AccountSection } from "./AccountSection";

afterEach(() => {
  cleanup();
});

const CURRENT = newId(SessionId);
const OTHER = newId(SessionId);

/** A screen API with the user's profile in memory, keeping the calls. */
function fakeApi() {
  const profile: {
    name: string;
    github_login: string;
    avatar: { kind: "emoji"; emoji: string; color: "sky" } | null;
  } = { name: "Owner", github_login: "owner", avatar: null };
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
            locale: "en",
            retention_days: 90,
            profile,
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
      if (operation === "rename_profile") {
        const { name } = SCREEN_API.rename_profile.input.parse(input);
        profile.name = name === "" ? profile.github_login : name;
      }
      if (operation === "set_profile_avatar") {
        const { avatar } = SCREEN_API.set_profile_avatar.input.parse(input);
        profile.avatar =
          avatar?.kind === "emoji"
            ? { kind: "emoji", emoji: avatar.emoji, color: "sky" }
            : null;
        raw = {
          status: "ok",
          message_id: "I05",
          data: { avatar: profile.avatar },
        };
      }
      const result = parseScreenResult(operation, raw);
      return Promise.resolve(
        result === null
          ? { kind: "network_error", message_id: "E02" }
          : { kind: "result", result },
      );
    },
  };
  return { api, calls };
}

async function renderAccount(api: ScreenApiClient) {
  const onSignedOut = vi.fn();
  render(
    <AppProvider api={api} navigate={vi.fn()} pollIntervalMs={0}>
      <AccountSection onSignedOut={onSignedOut} />
    </AppProvider>,
  );
  await act(() => Promise.resolve());
  return onSignedOut;
}

describe("AccountSection", () => {
  it("shows the name and which GitHub login is signed in, and renames in place", async () => {
    const { api, calls } = fakeApi();
    await renderAccount(api);
    expect(screen.getByText("Owner")).toBeTruthy();
    expect(screen.getByText("Signed in with GitHub (owner)")).toBeTruthy();

    fireEvent.click(screen.getByTitle("Edit name"));
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Takuma" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await Promise.resolve();
    });
    expect(calls.find((c) => c.operation === "rename_profile")?.input).toEqual({
      name: "Takuma",
    });
    expect(await screen.findByText("Takuma")).toBeTruthy();
  });

  it("changes the icon with emoji or an image only, without brand icons", async () => {
    const { api, calls } = fakeApi();
    await renderAccount(api);
    fireEvent.click(screen.getByRole("button", { name: "Change icon" }));
    const picker = screen.getByRole("dialog", { name: "Change icon" });
    expect(
      within(picker).queryByRole("radio", { name: "Provider" }),
    ).toBeNull();
    fireEvent.click(within(picker).getByRole("button", { name: "🤖" }));
    await act(async () => {
      fireEvent.click(within(picker).getByRole("button", { name: "Done" }));
      await Promise.resolve();
    });
    expect(
      calls.find((c) => c.operation === "set_profile_avatar")?.input,
    ).toMatchObject({ avatar: { kind: "emoji", emoji: "🤖" } });
  });

  it("lists logins by browser and system, and goes to the signed-out page after signing this one out", async () => {
    const { api, calls } = fakeApi();
    const onSignedOut = await renderAccount(api);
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
});
