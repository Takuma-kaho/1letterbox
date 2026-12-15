import { provisionKey, personalKey } from "../../store/personal-key";
import { storeName } from "../../store/data-store";
import { confirmEnrollment, readStep } from "../../store/registration";
import { activeAccount } from "../../store/directory";
import {
  registerAccessRoute,
  type RouteStore,
} from "../../store/access-routes";
import { getUser, insertUser } from "../../store/users";
import {
  deleteSession,
  insertSession,
  listSessions,
} from "../../store/sessions";
import { systemClock } from "../../shared/clock";
import { SESSION_TTL_MS } from "../../shared/config";
import { randomPart, newId, SessionId, type UserId } from "../../shared/ids";
import { encryptSecret, importSecretKey, sha256Hex } from "../../shared/crypto";
import type { Enrollment } from "../../shared/contract";
import { device, prove, remember, trusted } from "./device";

export type LoginProof = {
  gateToken: string;
  challenge: string;
  response: unknown;
  recovery?: string;
};
export type Admission = {
  id: UserId;
  signup: Enrollment | null;
  browser: string;
  trusted: string | null;
  proof?: LoginProof;
};
export async function admit(
  env: Env,
  store: RouteStore,
  object: DurableObjectId,
  input: Admission,
) {
  const { id, signup, proof } = input,
    { db, kv } = store;
  if (
    !object.equals(
      env.DATA_STORE.idFromName(storeName({ edition: "hosted", user_id: id })),
    ) ||
    !(await activeAccount(env, id))
  )
    throw Error("Account unavailable");
  if (env.BILLING) kv.put("billing-linked", true);
  const user = getUser(db);
  if (!user) {
    if (!signup) throw Error("Registration required");
    if (!kv.get("data-key:v1")) await provisionKey(kv, env, id);
    const key = await importSecretKey(await personalKey(kv, env, id));
    kv.put("contact", await encryptSecret(key, signup.email, "contact:" + id));
    kv.put("provider", signup.provider);
    await confirmEnrollment(env, id, signup.plan, signup.accepted);
    insertUser(db, {
      id,
      github_login: signup.provider === "google" ? "Google" : "GitHub",
      locale: signup.locale,
      retention_days: signup.plan === "free" ? 30 : 365,
      display_name: null,
      avatar: null,
      created_at: signup.accepted,
    });
  } else if (user.id !== id) throw Error("Wrong owner");
  const now = systemClock.now();
  let backup: string | null = null;
  if (device(kv)) {
    if (proof) {
      // A rejected proof must not reset the store's concurrency gate.
      try {
        backup = await prove(
          kv,
          String(env.HOSTED_APP_ORIGIN),
          proof.challenge,
          proof.response,
          proof.recovery ? "replace" : "login",
          proof.recovery,
          async () => {
            // Only the first verified attempt may change the key or open a session.
            if (!(await readStep(env, proof.gateToken, true)))
              throw Error("Expired login");
          },
        );
      } catch {
        return null;
      }
    } else if (
      !(await trusted(
        kv,
        listSessions(db)
          .filter((s) => s.expires_at > now)
          .map((s) => s.id),
        input.trusted,
      ))
    )
      return null;
  } else if (proof) throw Error("Device removed");
  const token = randomPart(43),
    session = newId(SessionId);
  insertSession(db, {
    id: session,
    token_hash: await sha256Hex(token),
    device_name: input.browser,
    last_used_at: now,
    expires_at: now + SESSION_TTL_MS,
  });
  try {
    await registerAccessRoute(
      env,
      store,
      id,
      { kind: "session", target: session },
      token,
    );
  } catch (error) {
    deleteSession(db, session);
    throw error;
  }
  return {
    token,
    backup,
    trust: device(kv) ? await remember(kv, session) : null,
  };
}
