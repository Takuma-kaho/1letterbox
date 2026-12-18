// Paying for the Standard plan on the website: POST /api/checkout opens a
// Stripe Checkout page for the monthly or yearly price, and
// GET /api/checkout/session tells the "done" page what was paid.
// Until hosted accounts exist, a payment is not tied to any account yet; this
// runs against Stripe's test mode only.
import { z } from "zod";

export type CheckoutEnv = {
  /** A restricted Stripe key that can only write Checkout Sessions. A secret. */
  readonly STRIPE_SECRET_KEY?: string;
  /** Stripe price IDs of the Standard plan. Not secret. */
  readonly STRIPE_PRICE_MONTH: string;
  readonly STRIPE_PRICE_YEAR: string;
  /** A few checkout pages per minute per address. */
  readonly CHECKOUT_LIMIT: RateLimit;
};

type CheckoutResult =
  | { ok: true; url: string }
  | { ok: false; error: "invalid" | "limit" | "unavailable" | "failed" };

type SessionResult =
  | { ok: true; paid: boolean; email: string | null; amount: number }
  | { ok: false; error: "invalid" | "unavailable" | "failed" };

const STRIPE_API = "https://api.stripe.com/v1/checkout/sessions";
const SESSION_ID = /^cs_(test|live)_[A-Za-z0-9]{10,200}$/;

const CheckoutFields = z.object({ interval: z.enum(["month", "year"]) });

const StripeSession = z.object({
  url: z.string().nullable().optional(),
  payment_status: z.string(),
  amount_total: z.number().nullable(),
  currency: z.literal("usd"),
  customer_details: z
    .object({ email: z.string().nullable() })
    .nullable()
    .optional(),
});

function reply<T>(result: T, status = 200): Response {
  return Response.json(result, { status });
}

async function stripe(
  env: CheckoutEnv,
  path: string,
  init: RequestInit = {},
): Promise<z.infer<typeof StripeSession> | null> {
  const response = await fetch(STRIPE_API + path, {
    ...init,
    headers: {
      Authorization: `Bearer ${env.STRIPE_SECRET_KEY ?? ""}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
  });
  if (!response.ok) return null;
  const parsed = StripeSession.safeParse(await response.json());
  return parsed.success ? parsed.data : null;
}

/** POST /api/checkout with `interval=month|year`: answers the Checkout URL to open. */
export async function handleCheckout(
  request: Request,
  env: CheckoutEnv,
): Promise<Response> {
  if (request.method !== "POST")
    return reply<CheckoutResult>({ ok: false, error: "invalid" }, 405);
  if (!env.STRIPE_SECRET_KEY)
    return reply<CheckoutResult>({ ok: false, error: "unavailable" }, 503);
  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const { success } = await env.CHECKOUT_LIMIT.limit({ key: ip });
  if (!success)
    return reply<CheckoutResult>({ ok: false, error: "limit" }, 429);

  const fields = CheckoutFields.safeParse(
    Object.fromEntries(await request.formData()),
  );
  if (!fields.success)
    return reply<CheckoutResult>({ ok: false, error: "invalid" }, 400);

  const yearly = fields.data.interval === "year";
  const price = yearly ? env.STRIPE_PRICE_YEAR : env.STRIPE_PRICE_MONTH;
  if (!price)
    return reply<CheckoutResult>({ ok: false, error: "unavailable" }, 503);
  const origin = new URL(request.url).origin;
  const body = new URLSearchParams({
    mode: "subscription",
    "adaptive_pricing[enabled]": "false",
    "line_items[0][price]": price,
    "line_items[0][quantity]": "1",
    locale: "auto",
    success_url: `${origin}/signup/done/?interval=${fields.data.interval}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/signup/plan/`,
  });
  const session = await stripe(env, "", { method: "POST", body });
  if (!session?.url || session.amount_total !== (yearly ? 7000 : 700))
    return reply<CheckoutResult>({ ok: false, error: "failed" }, 502);
  return reply<CheckoutResult>({ ok: true, url: session.url });
}

/** GET /api/checkout/session?id=cs_...: whether it was paid, by whom, and how much. */
export async function handleSession(
  request: Request,
  env: CheckoutEnv,
): Promise<Response> {
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (request.method !== "GET" || !SESSION_ID.test(id))
    return reply<SessionResult>({ ok: false, error: "invalid" }, 400);
  if (!env.STRIPE_SECRET_KEY)
    return reply<SessionResult>({ ok: false, error: "unavailable" }, 503);
  const session = await stripe(env, `/${id}`);
  if (!session)
    return reply<SessionResult>({ ok: false, error: "failed" }, 502);
  return reply<SessionResult>({
    ok: true,
    paid: session.payment_status === "paid",
    email: session.customer_details?.email ?? null,
    amount: session.amount_total ?? 0,
  });
}
