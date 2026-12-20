// Each transition consumes its encrypted browser-bound handle. The browser
// never supplies an identity, a verified contact flag or a tenant ID.
import { billing } from "../settings/billing";
import { z } from "zod";
import { Provider, Plan } from "../../shared/contract";
import { randomPart, UserId } from "../../shared/ids";
import { systemClock } from "../../shared/clock";
import { sha256Hex } from "../../shared/crypto";
import {
  signInUrl,
  exchangeIdentity,
  sendProof,
} from "../../external/identity";
import { getDataStore, storeName, tenantOf } from "../../store/data-store";
import {
  findIdentity,
  identityKey,
  rate,
  readStep,
  reserveIdentity,
  stage,
  withDeliveryStep,
} from "../../store/registration";
import { sessionRoute } from "./route";

const Start = z.object({
  provider: Provider,
  mode: z.enum(["signup", "login"]),
  withdrawal: z.object({ id: UserId, session: z.string() }).optional(),
  back: z.string(),
  verifier: z.string(),
  state: z.string(),
});
const Contact = z.object({
  key: z.string(),
  provider: Provider,
  email: z.email().nullable(),
  back: z.string(),
  code: z.string().optional(),
});
const Gate = z.object({ id: UserId, back: z.string() });
function decodeOptions(raw: string) {
  return z.looseObject({ challenge: z.string() }).parse(JSON.parse(raw));
}
const Action = z.enum(["enable", "disable", "login", "replace"]);
const Challenge = z.object({
  action: Action,
  expected: z.string(),
  gate: Gate.optional(),
  gateHash: z.string().optional(),
  session: z.string().optional(),
});
type Browser = { browser: string; trusted: string | null; locale: string };
function store(env: Env, id: UserId) {
  return env.DATA_STORE.getByName(
    storeName({ edition: "hosted", user_id: id }),
  );
}
export async function start(
  env: Env,
  provider: string,
  mode: string,
  back: string,
  ip: string,
  verifier: string,
  challenge: string,
  adding = false,
) {
  if (!(await rate(env, "start:" + ip, 10, 60))) throw Error("Throttled");
  const state = randomPart(43);
  const flow = Start.parse({ provider, mode, back, verifier, state });
  return {
    url: signInUrl(env, flow.provider, state, challenge, adding),
    step: await stage(env, flow),
  };
}
async function withdrawalOwner(env: Env, session: string | null) {
  const scoped = await sessionRoute(env, session);
  if (!scoped || !session) throw Error("Session required");
  const tenant = tenantOf(scoped);
  if (tenant.edition !== "hosted") throw Error("Unavailable");
  return { id: tenant.user_id, session: await sha256Hex(session) };
}
export async function startWithdrawal(
  env: Env,
  session: string | null,
  provider: unknown,
  verifier: string,
  challenge: string,
) {
  const owner = await withdrawalOwner(env, session);
  if (!(await rate(env, "withdraw:" + owner.id, 5, 600)))
    throw Error("Throttled");
  const state = randomPart(43);
  const flow = Start.parse({
    provider,
    mode: "login",
    back: "/settings?tab=account",
    state,
    verifier,
    withdrawal: owner,
  });
  return {
    url: signInUrl(env, flow.provider, state, challenge),
    step: await stage(env, flow),
  };
}
export async function withdraw(
  env: Env,
  session: string | null,
  token: string,
  input: unknown,
) {
  z.strictObject({ confirmed: z.literal(true) }).parse(input);
  const owner = await withdrawalOwner(env, session);
  const proof = z
    .object({ purpose: z.literal("withdraw"), id: UserId, session: z.string() })
    .parse(await readStep(env, token, true));
  if (!session || proof.id !== owner.id || proof.session !== owner.session)
    throw Error("Invalid confirmation");
  if (!(await store(env, proof.id).withdraw(session, proof.id)))
    throw Error("Expired session");
}

export async function finish(
  env: Env,
  token: string,
  provider: string,
  state: string,
  code: string,
  browser: Browser,
  existing?: (owner: UserId) => Promise<string | null>,
) {
  const flow = Start.parse(await readStep(env, token, true));
  if (!state || flow.state !== state || provider !== flow.provider || !code)
    throw Error("Invalid callback");
  const identity = await exchangeIdentity(
    env,
    flow.provider,
    code,
    flow.verifier,
  );
  const key = await identityKey(env, identity),
    record = await findIdentity(env, key);
  const { back } = flow;
  if (flow.withdrawal) {
    if (record?.user_id !== flow.withdrawal.id) throw Error("Wrong identity");
    return {
      url: back + "&withdraw=confirm",
      step: await stage(env, { purpose: "withdraw", ...flow.withdrawal }),
    };
  }
  if (record && (await store(env, record.user_id).belongsTo(record.user_id))) {
    const id = record.user_id;
    const known = await existing?.(id);
    if (known) return { url: back, token: known };
    const result = await store(env, id).onboard({
      ...browser,
      id,
      signup: null,
    });
    if (result) return { url: back, ...result };
    return { url: "/verify", step: await stage(env, { id, back }) };
  }
  if (flow.mode !== "signup")
    return { url: "/login?error=missing&return=" + encodeURIComponent(back) };
  return {
    url: "/join",
    step: await stage(env, { provider, key, email: identity.email, back }),
  };
}
export async function pending(env: Env, token: string) {
  const { email, code, provider } = Contact.parse(
    await readStep(env, token, false),
  );
  return {
    email,
    verified: !!email && !code,
    provider,
    test: !env.BILLING && env.HOSTED_TEST_PLANS === "enabled",
    paid: env.HOSTED_TEST_PLANS === "enabled" || !!env.BILLING,
    site: env.HOSTED_SITE_ORIGIN,
  };
}
export async function contact(env: Env, token: string, input: unknown) {
  const { email } = z.object({ email: z.email().max(254) }).parse(input);
  const flow = Contact.parse(await readStep(env, token, false));
  if (
    !(await rate(env, "contact:" + flow.key, 3, 600)) ||
    !(await rate(env, "to:" + email.toLowerCase(), 3, 600))
  )
    throw Error("Throttled");
  const code = randomPart(8);
  return withDeliveryStep(env, token, async () => {
    const step = await stage(env, {
      ...flow,
      email,
      code: await sha256Hex(code),
    });
    await sendProof(env, email, code);
    return { step };
  });
}
export async function enroll(
  env: Env,
  token: string,
  input: unknown,
  browser: Browser,
) {
  const { code, plan: requested } = z
    .object({
      code: z.string().optional(),
      plan: Plan,
      accepted: z.literal(true),
    })
    .parse(input);
  const flow = Contact.parse(await readStep(env, token, false));
  if (
    !flow.email ||
    (flow.code &&
      (!code ||
        !(await rate(env, "code:" + flow.key, 5, 600)) ||
        flow.code !== (await sha256Hex(code))))
  )
    throw Error("Verify contact");
  const plan = env.BILLING ? "free" : requested;
  if (plan !== "free" && env.HOSTED_TEST_PLANS !== "enabled")
    throw Error("Billing unavailable");
  if (!(await readStep(env, token, true))) throw Error("Expired");
  const record = await reserveIdentity(env, flow.key, plan),
    id = record.user_id;
  const result = await store(env, id).onboard({
    ...browser,
    id,
    signup: {
      provider: flow.provider,
      email: flow.email,
      locale: browser.locale,
      plan,
      accepted: systemClock.now(),
    },
  });
  if (result && env.BILLING && requested !== "free") {
    const fallback = "/settings?tab=plan";
    try {
      const { url } = await billing(env, id, "checkout", "free", requested);
      return { ...result, url: url ?? fallback };
    } catch {
      return { ...result, url: fallback };
    }
  }
  return result
    ? { url: flow.back, ...result }
    : { url: "/verify", step: await stage(env, { id, back: flow.back }) };
}
export async function options(
  env: Env,
  token: string,
  session: string | null,
  input: unknown,
) {
  const { action } = z.object({ action: Action }).parse(input);
  if (action === "login" || action === "replace") {
    const gate = Gate.parse(await readStep(env, token, false));
    const options = decodeOptions(
      await store(env, gate.id).deviceChallenge(action === "replace"),
    );
    return {
      options,
      step: await stage(env, {
        action,
        gate,
        gateHash: await sha256Hex(token),
        expected: options.challenge,
      }),
    };
  }
  const scoped = await sessionRoute(env, session);
  if (!scoped || !session) throw Error("Unauthorized");
  const options = decodeOptions(
    await getDataStore(scoped).deviceChallenge(action === "enable"),
  );
  return {
    options,
    step: await stage(env, {
      action,
      session: await sha256Hex(session),
      expected: options.challenge,
    }),
  };
}
export async function verify(
  env: Env,
  token: string,
  attempt: string,
  session: string | null,
  input: unknown,
  browser: Browser,
) {
  const { response, recovery } = z
    .object({ response: z.unknown(), recovery: z.string().optional() })
    .parse(input);
  const {
    gate,
    gateHash,
    expected,
    action,
    session: hash,
  } = Challenge.parse(await readStep(env, attempt, true));
  if (action === "enable" || action === "disable") {
    const scoped = await sessionRoute(env, session);
    if (!scoped || !session || hash !== (await sha256Hex(session)))
      throw Error("Unauthorized");
    return getDataStore(scoped).changeDevice(
      session,
      action,
      expected,
      response,
    );
  }
  if (
    !gate ||
    gateHash !== (await sha256Hex(token)) ||
    !(await rate(env, "verify:" + gate.id, 8, 600))
  )
    throw Error("Invalid challenge");
  if (action === "replace" && !recovery) throw Error("Missing recovery");
  const current = Gate.parse(await readStep(env, token, false));
  if (current.id !== gate.id) throw Error("Invalid flow");
  const result = await store(env, gate.id).onboard({
    ...browser,
    id: gate.id,
    signup: null,
    proof: {
      gateToken: token,
      challenge: expected,
      response,
      ...(action === "replace" && recovery ? { recovery } : {}),
    },
  });
  if (!result) throw Error("Device rejected");
  return { ...result, url: current.back };
}
