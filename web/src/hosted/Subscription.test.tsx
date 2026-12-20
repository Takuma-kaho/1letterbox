import { LOCALES } from "../../../src/shared/i18n";
import { t } from "../lib/i18n";
import { planRate, usd } from "./prices";
import {
  screen,
  render,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { vi, afterEach, it, expect } from "vitest";
import { planLimits } from "../../../src/shared/contract";
import { Subscription } from "./Subscription";
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it("requires a selection within limits and explicit acceptance before downgrade", async () => {
  const account = {
    email: "user@example.org",
    plan: "month",
    test: true,
    renewal: Date.UTC(2027, 1, 15),
    pending: null,
    limits: planLimits("month", 1),
    sends: 120,
    agents: ["A", "B", "C"].map((id) => ({ id, label: id })),
    addresses: [],
    connections: [],
    passkey: false,
  };
  const fetcher = vi.fn((_url: string, init: RequestInit) =>
    Promise.resolve(
      Response.json(
        init.method === "POST"
          ? { ...account, pending: { plan: "free", at: account.renewal } }
          : account,
      ),
    ),
  );
  vi.stubGlobal("fetch", fetcher);
  // jsdom has no native dialog methods.
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.open = true;
    },
    close(this: HTMLDialogElement) {
      this.open = false;
    },
  });
  render(<Subscription locale="ja" navigate={vi.fn()} />);
  fireEvent.click(await screen.findByText("フリーに変更"));
  const submit = screen.getByText("フリーへの変更を予約");
  expect(submit.hasAttribute("disabled")).toBe(true);
  expect(screen.getByText(/翌月まで送信/)).toBeTruthy();
  expect(screen.getByText(/変更日から30日後/)).toBeTruthy();
  fireEvent.click(screen.getByLabelText("A"));
  fireEvent.click(screen.getByLabelText("B"));
  expect(screen.getByLabelText("C").hasAttribute("disabled")).toBe(true);
  expect(submit.hasAttribute("disabled")).toBe(true);
  fireEvent.click(screen.getByLabelText(/削除条件を確認/));
  fireEvent.click(submit);
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  expect(fetcher.mock.calls[1]?.[1].body).toBe(
    JSON.stringify({
      from: "month",
      to: "free",
      confirmed: true,
      keep: { agents: ["A", "B"], addresses: [], connections: [] },
    }),
  );
  expect(await screen.findByText("変更予約を取り消す")).toBeTruthy();
});
it("keeps billing recovery available without a second checkout during payment issues", async () => {
  vi.stubGlobal("fetch", () =>
    Promise.resolve(
      Response.json({
        email: "me@example.org",
        plan: "free",
        test: false,
        billing: true,
        paymentAction: true,
        renewal: null,
        pending: null,
        limits: planLimits("free", 1),
        sends: 0,
        agents: [],
        addresses: [],
        connections: [],
        passkey: false,
      }),
    ),
  );
  render(<Subscription locale="ja" navigate={vi.fn()} />);
  expect(await screen.findByText("Stripeでお支払いを管理")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toContain("お支払い方法");
  expect(screen.queryByText(/スタンダード/)).toBeNull();
});

const freeAccount = {
  provider: "google",
  email: "user@example.org",
  plan: "free",
  test: false,
  billing: true,
  renewal: null,
  pending: null,
  limits: planLimits("free", 1),
  sends: 120,
  agents: [],
  addresses: [],
  connections: [],
  passkey: false,
};

it("previews the selected annual price without starting a charge", async () => {
  const fetcher = vi.fn(() => Promise.resolve(Response.json(freeAccount)));
  vi.stubGlobal("fetch", fetcher);
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.open = true;
    },
  });
  const navigate = vi.fn();
  const { rerender } = render(<Subscription locale="ja" navigate={navigate} />);
  fireEvent.click(
    await screen.findByRole("button", { name: "プランを比較する" }),
  );
  expect(navigate).toHaveBeenCalledWith("/settings?tab=compare");
  expect(screen.queryByText("お支払い")).toBeNull();
  expect(screen.getAllByRole("progressbar")).toHaveLength(4);
  expect(
    screen
      .getByRole("progressbar", { name: "今月の送信" })
      .getAttribute("value"),
  ).toBe("100");
  expect(screen.getByText("120")).toBeTruthy();
  rerender(<Subscription locale="ja" comparing navigate={navigate} />);
  expect(
    screen
      .getByRole("button", { name: "現在のプラン" })
      .hasAttribute("disabled"),
  ).toBe(true);
  const annual = await screen.findByRole("radio", { name: "年払い" });
  fireEvent.click(annual);
  expect(annual.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "Standard に変更" }));
  const dialog = screen.getByRole("dialog");
  expect(dialog.textContent).toContain("Standard · 年払い");
  expect(dialog.textContent).toContain("US$70（税込）");
  expect(dialog.textContent).toContain("次回更新日（目安）");
  expect(dialog.textContent).toContain("Stripe アカウントは不要");
  expect(dialog.textContent).not.toContain("テスト環境");
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each([
  ["google", "Google"],
  ["github", "GitHub"],
])(
  "shows the %s identity icon and a link to the plan",
  async (provider, name) => {
    vi.stubGlobal("fetch", () =>
      Promise.resolve(Response.json({ ...freeAccount, provider })),
    );
    const navigate = vi.fn();
    render(<Subscription locale="ja" security navigate={navigate} />);
    const verify = await screen.findByRole("button", {
      name: name + "で本人確認",
    });
    expect(verify.querySelector("svg")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "プランを確認" }));
    expect(navigate).toHaveBeenCalledWith("/settings?tab=plan");
  },
);

it.each([
  ["month", "US$7"],
  ["year", "US$70"],
])(
  "displays the %s renewal, masked card, and paid invoices without checkout",
  async (plan, amount) => {
    const fetcher = vi.fn((_url: string, init: RequestInit) =>
      Promise.resolve(
        Response.json(
          init.method === "POST"
            ? {
                card: { brand: "visa", last4: "1234", month: 9, year: 2031 },
                invoices: Array.from({ length: 12 }, (_, i) => ({
                  at: Date.UTC(2026, 11 - i, 19, 12),
                  cents: 700,
                  period: i === 0 ? "month" : null,
                  card: i === 0 ? { brand: "mastercard", last4: "5678" } : null,
                })),
              }
            : {
                ...freeAccount,
                plan,
                limits: planLimits("month", 1),
                renewal: Date.UTC(2027, 0, 19, 12),
              },
        ),
      ),
    );
    vi.stubGlobal("fetch", fetcher);
    render(<Subscription locale="ja" navigate={vi.fn()} />);
    expect(await screen.findByText(/Visa.*1234/)).toBeTruthy();
    expect(screen.getByText(/有効期限.*09 \/ 31/)).toBeTruthy();
    expect(screen.getByText("2027年1月19日")).toBeTruthy();
    expect(screen.getByText(amount)).toBeTruthy();
    fireEvent.click(screen.getByText("履歴を見る"));
    expect(screen.getAllByText("支払済み")).toHaveLength(3);
    expect(screen.getByText("Standard · 月払い")).toBeTruthy();
    expect(screen.getByText("•••• 5678")).toBeTruthy();
    expect(screen.getAllByText(/1234/)).toHaveLength(1);
    expect(screen.getAllByText("—")).toHaveLength(4);
    fireEvent.click(screen.getByText("残り9件を表示"));
    expect(screen.getAllByText("支払済み")).toHaveLength(12);
    fireEvent.click(screen.getByText("3件に戻す"));
    expect(screen.getAllByText("支払済み")).toHaveLength(3);
    fireEvent.click(screen.getByText("履歴を閉じる"));
    expect(screen.queryByText("支払済み")).toBeNull();
    expect(fetcher.mock.calls.map((c) => c[1].body)).toEqual([
      undefined,
      JSON.stringify({ details: true, history: true }),
    ]);
  },
);

it("shows Stripe fallback without inventing a payment, renewal, or card on downgrade", async () => {
  vi.stubGlobal("fetch", (_url: string, init: RequestInit) =>
    Promise.resolve(
      init.method === "POST"
        ? new Response(null, { status: 503 })
        : Response.json({
            ...freeAccount,
            plan: "month",
            pending: { plan: "free", at: Date.UTC(2027, 0, 19) },
            renewal: Date.UTC(2027, 0, 19),
          }),
    ),
  );
  render(<Subscription locale="ja" navigate={vi.fn()} />);
  expect(
    (await screen.findAllByText("Stripeでご確認ください。")).length,
  ).toBeGreaterThan(0);
  expect(screen.getByText("変更予約を取り消す")).toBeTruthy();
  expect(screen.queryByText("次回請求予定額")).toBeNull();
  expect(screen.queryByText("請求はありません")).toBeNull();
  expect(screen.queryByText("次回更新日")).toBeNull();
});

it.each([true, false])(
  "links usage to Gmail setup with readiness %s",
  async (ready) => {
    const navigate = vi.fn();
    vi.stubGlobal("fetch", () =>
      Promise.resolve(
        Response.json({
          ...freeAccount,
          connections: [{ id: "a", label: "a", ready }],
        }),
      ),
    );
    render(<Subscription locale="ja" navigate={navigate} />);
    fireEvent.click(await screen.findByText(ready ? "利用可能" : "設定途中"));
    expect(navigate).toHaveBeenCalledWith("/settings?tab=connections");
    expect(
      screen
        .getByRole("progressbar", { name: "Gmail 連携" })
        .getAttribute("value"),
    ).toBe("1");
  },
);

it("keeps prior payments visible after returning to Free", async () => {
  vi.stubGlobal("fetch", (_url: string, init: RequestInit) =>
    Promise.resolve(
      Response.json(
        init.method === "POST"
          ? { card: null, invoices: [{ at: 123000, cents: 700 }] }
          : { ...freeAccount, hasCustomer: true },
      ),
    ),
  );
  render(<Subscription locale="ja" navigate={vi.fn()} />);
  fireEvent.click(await screen.findByText("履歴を見る"));
  expect(screen.getByText("US$7")).toBeTruthy();
  expect(screen.queryByText("カードを変更")).toBeNull();
  expect(screen.getByText(/過去の請求書/)).toBeTruthy();
});

it.each(LOCALES)(
  "uses the account language for prices and terms in %s",
  async (locale) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(Response.json(freeAccount))),
    );
    render(<Subscription locale={locale} navigate={vi.fn()} comparing />);
    expect(
      await screen.findByText(t(locale, "hostedAccount.choose")),
    ).toBeTruthy();
    expect(
      screen.getByText(planRate(locale, false), {
        normalizer: (value) => value,
      }),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("radio", { name: t(locale, "hostedPlan.year") }),
    );
    expect(
      screen.getByText(planRate(locale, true), {
        normalizer: (value) => value,
      }),
    ).toBeTruthy();
    expect(screen.getByText(t(locale, "hostedAuth.terms"))).toBeTruthy();
  },
);

it("keeps cents and US currency when formatting past invoices", () => {
  expect(usd("ja", 700)).toBe("US$7");
  expect(usd("en", 725)).toBe("US$7.25");
  expect(usd("de", 725)).toMatch(/^7,25\s+(?:US\$|USD)$/);
});
