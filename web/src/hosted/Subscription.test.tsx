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
  render(<Subscription ja navigate={vi.fn()} />);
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
  render(<Subscription ja navigate={vi.fn()} />);
  expect(await screen.findByText("Stripeでお支払いを管理")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toContain("お支払い方法");
  expect(screen.queryByText(/スタンダード/)).toBeNull();
});
