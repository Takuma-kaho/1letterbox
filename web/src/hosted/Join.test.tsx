import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { it, expect, afterEach, vi } from "vitest";
import { Join, Backup } from "./Join";
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  history.replaceState({}, "", "/");
});
it("shows only social sign-in and keeps the OAuth return path", () => {
  history.replaceState({}, "", "/login?return=%2Foauth%2Fauthorize");
  render(<Join />);
  expect(screen.getByText(/Google/).getAttribute("href")).toBe(
    "/auth/start/google?return=%2Foauth%2Fauthorize&mode=login",
  );
  expect(screen.getByText(/GitHub/)).toBeTruthy();
  expect(screen.queryByRole("textbox")).toBeNull();
});
it("links missing accounts to signup with the original return path", () => {
  history.replaceState(
    {},
    "",
    "/login?error=missing&return=%2Foauth%2Fauthorize",
  );
  render(<Join />);
  expect(
    screen.getByRole("alert").querySelector("a")?.getAttribute("href"),
  ).toBe("/signup?return=%2Foauth%2Fauthorize");
});
it("requires consent and disables unavailable paid enrollment", async () => {
  history.replaceState({}, "", "/join");
  vi.stubGlobal("fetch", () =>
    Promise.resolve(
      Response.json({ email: "user@example.org", verified: true, paid: false }),
    ),
  );
  render(<Join />);
  const check = await screen.findByRole("checkbox");
  const next = screen.getByText(/Choose a plan|プランを選択/);
  expect(next.hasAttribute("disabled")).toBe(true);
  fireEvent.click(check);
  fireEvent.click(next);
  expect(
    screen.getByText(/Start free|無料ではじめる/).hasAttribute("disabled"),
  ).toBe(false);
  expect(screen.getByText(/Coming soon|準備中/).hasAttribute("disabled")).toBe(
    true,
  );
});
it("asks to save the new recovery code", () => {
  const done = vi.fn();
  render(<Backup code="one-time" ja done={done} />);
  fireEvent.click(screen.getByText("完了"));
  expect(done).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByText("完了"));
  expect(done).toHaveBeenCalledOnce();
});
