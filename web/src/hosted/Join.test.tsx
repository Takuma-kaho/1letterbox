import { LOCALES } from "../../../src/shared/i18n";
import { t } from "../lib/i18n";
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
it("keeps site navigation separate from signup and its return path", () => {
  history.replaceState({}, "", "/signup?return=%2Fmail");
  render(<Join />);
  expect(
    screen
      .getByRole("link", { name: /Back to 1LetterBox|トップに戻る/ })
      .getAttribute("href"),
  ).toBe("/");
  expect(
    screen.getByRole("link", { name: "1LetterBox" }).getAttribute("href"),
  ).toBe("/");
  expect(
    Array.from(screen.getByRole("main").querySelectorAll("footer a"), (link) =>
      link.getAttribute("href"),
    ),
  ).toEqual(["/terms/", "/privacy/"]);
  for (const provider of ["Google", "GitHub"]) {
    expect(
      screen
        .getByRole("link", { name: new RegExp(provider) })
        .getAttribute("href"),
    ).toBe(`/auth/start/${provider.toLowerCase()}?return=%2Fmail&mode=signup`);
  }
  expect(
    screen.getByRole("link", { name: /Sign in|ログイン/ }).getAttribute("href"),
  ).toBe("/login?return=%2Fmail");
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
  expect(screen.getByText("user@example.org")).toBeTruthy();
  expect(screen.queryByRole("textbox")).toBeNull();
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
  render(<Backup code="one-time" locale="ja" done={done} />);
  fireEvent.click(screen.getByText("完了"));
  expect(done).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByText("完了"));
  expect(done).toHaveBeenCalledOnce();
});

it.each([true, false])(
  "labels paid enrollment correctly when test mode is %s",
  async (test) => {
    history.replaceState({}, "", "/join");
    vi.stubGlobal("fetch", () =>
      Promise.resolve(
        Response.json({
          email: "user@example.org",
          verified: true,
          paid: true,
          test,
        }),
      ),
    );
    render(<Join />);
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(screen.getByText(/Choose a plan|プランを選択/));
    fireEvent.click(screen.getByRole("radio", { name: /Yearly|年払い/ }));
    expect(screen.getByText(/US\$70/)).toBeTruthy();
    expect(
      screen.getByText(
        test
          ? /Start trial simulation|テストで開始/
          : /Continue to Stripe|Stripeで支払いへ/,
      ),
    ).toBeTruthy();
    if (!test)
      expect(screen.queryByText(/Start trial simulation|請求なし/)).toBeNull();
  },
);

it.each(LOCALES)(
  "uses the browser language for login and recovery in %s",
  (locale) => {
    vi.stubGlobal("navigator", { language: locale });
    history.replaceState({}, "", "/login");
    const view = render(<Join />);
    expect(screen.getByRole("main").lang).toBe(locale);
    expect(screen.getByRole("heading").textContent).toBe(
      t(locale, "hostedAccount.login"),
    );
    view.rerender(<Backup locale={locale} done={vi.fn()} code="sample" />);
    expect(screen.getByRole("heading").textContent).toBe(
      t(locale, "hostedAccount.saveCode"),
    );
  },
);

it("shows an accepted withdrawal once when no other login remains", () => {
  history.replaceState({}, "", "/login");
  sessionStorage.setItem("withdrawn", "1");
  const view = render(<Join />);
  expect(screen.getByRole("status").textContent).toContain("deletion request");
  view.unmount();
  render(<Join />);
  expect(screen.queryByRole("status")).toBeNull();
});
