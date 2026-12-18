// The website's Stripe Checkout endpoints. Stripe itself is faked.
import { afterEach, describe, expect, it, vi } from "vitest";
import { handleCheckout, handleSession, type CheckoutEnv } from "./checkout";

function fakeEnv(opts: { allow?: boolean; key?: string | null } = {}) {
  const env: CheckoutEnv = {
    STRIPE_PRICE_MONTH: "price_month",
    STRIPE_PRICE_YEAR: "price_year",
    CHECKOUT_LIMIT: {
      limit: () => Promise.resolve({ success: opts.allow ?? true }),
    },
    ...(opts.key === null
      ? {}
      : { STRIPE_SECRET_KEY: opts.key ?? "rk_test_x" }),
  };
  return env;
}

function fakeStripe(status: number, body: unknown) {
  const calls: { url: string; body: string; init: RequestInit }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    calls.push({
      url:
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url,
      body: init?.body instanceof URLSearchParams ? init.body.toString() : "",
      init: init ?? {},
    });
    return Promise.resolve(Response.json(body, { status }));
  });
  return calls;
}

function post(interval: string): Request {
  const form = new FormData();
  form.set("interval", interval);
  return new Request("https://1letterbox.com/api/checkout", {
    method: "POST",
    body: form,
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("POST /api/checkout", () => {
  it("opens a subscription Checkout for the chosen price and answers its URL", async () => {
    const calls = fakeStripe(200, {
      url: "https://checkout.stripe.com/c/pay/cs_test_1",
      payment_status: "unpaid",
      amount_total: 7000,
      currency: "usd",
    });
    const response = await handleCheckout(post("year"), fakeEnv());
    expect(await response.json()).toEqual({
      ok: true,
      url: "https://checkout.stripe.com/c/pay/cs_test_1",
    });
    expect(calls).toHaveLength(1);
    const sent = new URLSearchParams(calls[0]?.body);
    expect(sent.get("mode")).toBe("subscription");
    expect(sent.get("adaptive_pricing[enabled]")).toBe("false");
    expect(sent.get("line_items[0][price]")).toBe("price_year");
    expect(sent.get("success_url")).toBe(
      "https://1letterbox.com/signup/done/?interval=year&session_id={CHECKOUT_SESSION_ID}",
    );
    expect(sent.get("cancel_url")).toBe("https://1letterbox.com/signup/plan/");
    expect(new Headers(calls[0]?.init.headers).get("Authorization")).toBe(
      "Bearer rk_test_x",
    );
  });

  it.each([
    ["jpy", 700],
    ["usd", 7000],
  ])(
    "rejects mismatched monthly checkout (%s, %i)",
    async (currency, amount) => {
      fakeStripe(200, {
        url: "https://checkout.stripe.com/c/pay/cs_test_wrong",
        payment_status: "unpaid",
        amount_total: amount,
        currency,
      });
      expect((await handleCheckout(post("month"), fakeEnv())).status).toBe(502);
    },
  );

  it("refuses a bad interval, too many tries, a missing key, and a Stripe error", async () => {
    fakeStripe(400, { error: { message: "No such price" } });
    expect((await handleCheckout(post("week"), fakeEnv())).status).toBe(400);
    expect(
      (await handleCheckout(post("month"), fakeEnv({ allow: false }))).status,
    ).toBe(429);
    expect(
      (await handleCheckout(post("month"), fakeEnv({ key: null }))).status,
    ).toBe(503);
    expect(
      (
        await handleCheckout(post("month"), {
          ...fakeEnv(),
          STRIPE_PRICE_MONTH: "",
        })
      ).status,
    ).toBe(503);
    const failed = await handleCheckout(post("month"), fakeEnv());
    expect(failed.status).toBe(502);
    expect(await failed.json()).toEqual({ ok: false, error: "failed" });
  });
});

describe("GET /api/checkout/session", () => {
  it("answers whether it was paid, by whom, and how much", async () => {
    const calls = fakeStripe(200, {
      payment_status: "paid",
      amount_total: 700,
      currency: "usd",
      customer_details: { email: "hanako@example.com" },
    });
    const response = await handleSession(
      new Request(
        "https://1letterbox.com/api/checkout/session?id=cs_test_a1B2c3D4e5F6",
      ),
      fakeEnv(),
    );
    expect(await response.json()).toEqual({
      ok: true,
      paid: true,
      email: "hanako@example.com",
      amount: 700,
    });
    expect(calls[0]?.url).toBe(
      "https://api.stripe.com/v1/checkout/sessions/cs_test_a1B2c3D4e5F6",
    );
  });

  it("does not pass anything but a session ID on to Stripe", async () => {
    const calls = fakeStripe(200, {});
    const response = await handleSession(
      new Request(
        "https://1letterbox.com/api/checkout/session?id=cs_test_x/../../customers",
      ),
      fakeEnv(),
    );
    expect(response.status).toBe(400);
    expect(calls).toHaveLength(0);
  });
});
