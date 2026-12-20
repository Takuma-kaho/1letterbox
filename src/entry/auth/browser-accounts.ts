// Slots are browser-local selectors, never authentication credentials. Only
// an unexpired session in a Secure, HttpOnly cookie can open a personal store.
import { SESSION_TTL_MS } from "../../shared/config";
import { lookupBrowser, sessionTag } from "../../ops/auth/route";
import {
  clearCookie,
  cookieValue,
  setCookie,
  SESSION_COOKIE,
  ACTIVE,
  slotName,
  TRUST,
} from "./cookies";

const ttl = SESSION_TTL_MS / 1000;
const maxAccounts = 8;
type Account = NonNullable<Awaited<ReturnType<typeof lookupBrowser>>>;

async function enumerate(req: Request, env: Env) {
  const current = cookieValue(req, SESSION_COOKIE);
  const slots = new Set(
    Array.from(
      (req.headers.get("Cookie") ?? "").matchAll(
        /(?:^|;\s*)__Host-box-([a-f0-9]{32})=/g,
      ),
      (m) => m[1]!,
    ),
  );
  if (slots.size > maxAccounts) throw Error("Too many accounts");
  const old: string[] = [];
  const accounts: Account[] = [];
  if (current) {
    const account = await lookupBrowser(env, current);
    if (account) accounts.push(account);
  }
  const saved = [...slots].filter((slot) => slot !== accounts[0]?.slot);
  const profiles = await Promise.all(
    saved.map(async (slot) => {
      const token = cookieValue(req, slotName(slot));
      return {
        slot,
        account:
          token && slot === (await sessionTag(token))
            ? await lookupBrowser(env, token)
            : null,
      };
    }),
  );
  for (const { slot, account } of profiles) {
    if (account && !accounts.some((a) => a.owner === account.owner))
      accounts.push(account);
    else old.push(slot);
  }
  return { current, accounts, old };
}

function clearSlots(headers: Headers, slots: string[]) {
  for (const slot of slots) {
    headers.append("Set-Cookie", clearCookie(slotName(slot)));
    headers.append("Set-Cookie", clearCookie(TRUST + "-" + slot));
  }
}
function save(headers: Headers, account: Account, trust?: string | null) {
  headers.append(
    "Set-Cookie",
    setCookie(slotName(account.slot), account.token, ttl),
  );
  if (trust)
    headers.append(
      "Set-Cookie",
      setCookie(TRUST + "-" + account.slot, trust, ttl),
    );
}

// A late API response can renew its own slot, but cannot change the selector.
async function activate(
  req: Request,
  headers: Headers,
  previous: Account | undefined,
  next: Account,
  trust?: string | null,
) {
  if (previous && previous.slot !== next.slot) {
    if (!(await previous.store.setBrowserDelivery(previous.token, false)))
      throw Error("Login expired");
  }
  try {
    if (!(await next.store.setBrowserDelivery(next.token, true)))
      throw Error("Login expired");
  } catch (error) {
    if (previous) await previous.store.setBrowserDelivery(previous.token, true);
    throw error;
  }
  if (previous && !cookieValue(req, ACTIVE))
    save(headers, previous, cookieValue(req, TRUST));
  save(headers, next, trust);
  headers.append("Set-Cookie", setCookie(ACTIVE, next.slot, 365 * 86400));
  headers.append("Set-Cookie", clearCookie(SESSION_COOKIE));
  headers.append("Set-Cookie", clearCookie(TRUST));
}

export async function browserAccounts(req: Request, env: Env, body: unknown) {
  const { current, accounts, old } = await enumerate(req, env);
  const active = accounts.find((a) => a.token === current);
  if (!active) return new Response(null, { status: 401 });
  const headers = new Headers({ "Cache-Control": "no-store" });
  clearSlots(headers, old);
  if (body === "list")
    return Response.json(
      {
        accounts: accounts.map((a) => ({
          ...a.profile,
          slot: a.slot,
          current: a === active,
        })),
        canAdd: accounts.length < maxAccounts,
      },
      { headers },
    );
  const target = accounts.find((a) => a.slot === body);
  if (!target) return new Response(null, { status: 404 });
  if (target !== active) await activate(req, headers, active, target);
  return Response.json({ url: "/" }, { headers });
}

export async function savedLogin(req: Request, env: Env, owner: string) {
  const { accounts } = await enumerate(req, env);
  const known = accounts.find((a) => a.owner === owner);
  if (known) return known.token;
  if (accounts.length >= maxAccounts) throw Error("Too many accounts");
  return null;
}

export async function selectLogin(
  req: Request,
  env: Env,
  headers: Headers,
  token: string,
  trust?: string | null,
) {
  const { accounts, old, current } = await enumerate(req, env);
  const previous = accounts.find((a) => a.token === current);
  const next =
    accounts.find((a) => a.token === token) ??
    (await lookupBrowser(env, token));
  if (!next || (accounts.length >= maxAccounts && !accounts.includes(next)))
    throw Error("Login unavailable");
  clearSlots(headers, old);
  await activate(req, headers, previous, next, trust);
}

export async function forgetCurrent(req: Request, env: Env, headers: Headers) {
  const slot = cookieValue(req, ACTIVE);
  if (!slot || !/^[a-f0-9]{32}$/.test(slot)) return;
  const { accounts, old } = await enumerate(req, env);
  clearSlots(headers, [...new Set([...old, slot])]);
  const next = accounts.find((a) => a.slot !== slot);
  if (next) {
    await activate(req, headers, undefined, next);
    headers.set("Location", "/");
  } else headers.append("Set-Cookie", clearCookie(ACTIVE));
}
