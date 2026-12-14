// A random data key belongs to exactly one store. Missing keys are not regenerated.
// See docs/04_design/01_external/07_security.md「9. 暗号化」
import {
  decryptSecret,
  encryptSecret,
  importSecretKey,
  signHmacHex,
} from "../shared/crypto";
import type { UserId } from "../shared/ids";
import { edition } from "../shared/tenant";
import { tenantOf } from "./data-store";
import { directory } from "./directory";
const KEY = "data-key:v1";

/** Provision once, during account creation. Never overwrite an existing key. */
export async function provisionKey(kv: SyncKvStorage, env: Env, id: UserId) {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const sealed = await encryptSecret(
    await importSecretKey(directory(env).wrap),
    btoa(String.fromCharCode(...raw)),
    KEY + ":" + id,
  );
  if (kv.get(KEY) !== undefined) throw new Error("Key already provisioned");
  kv.put(KEY, sealed);
}

/** Only the owning object unwraps its key. */
export async function personalKey(kv: SyncKvStorage, env: Env, id: UserId) {
  const sealed = kv.get(KEY);
  if (!(sealed instanceof Uint8Array)) throw new Error("Missing personal key");
  return decryptSecret(
    await importSecretKey(directory(env).wrap),
    sealed,
    KEY + ":" + id,
  );
}

/** Bind signed HTML frames to the current owner without sharing a data key. */
export async function frameKey(env: Env, id?: UserId) {
  if (edition(env) === "self-hosted") return env.ENCRYPTION_KEY;
  if (!id) {
    const tenant = tenantOf(env);
    if (tenant.edition !== "hosted") throw new Error("Missing owner");
    id = tenant.user_id;
  }
  const hex = await signHmacHex(directory(env).link, "frame:" + id);
  return btoa(
    String.fromCharCode(
      ...Array.from({ length: 32 }, (_, i) =>
        parseInt(hex.slice(2 * i, 2 * i + 2), 16),
      ),
    ),
  );
}
