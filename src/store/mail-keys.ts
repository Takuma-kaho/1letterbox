// Personal mail keys never leave the owning store. Only a key scoped to one
// exact R2 path can be returned to the pipeline.
import {
  decryptSecret,
  encryptSecret,
  importSecretKey,
  signHmacHex,
} from "../shared/crypto";
import type { UserId } from "../shared/ids";
import { personalKey } from "./personal-key";

const ACTIVE = "mail-key:active";
const slot = (version: number) => "mail-key:" + version;

function versionOf(kv: SyncKvStorage): number {
  const value = kv.get(ACTIVE);
  if (value === undefined) return 1;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 2)
    throw new Error("Invalid mail key version");
  return value;
}

async function derive(key: string, context: string) {
  const hex = await signHmacHex(key, context);
  return btoa(
    String.fromCharCode(
      ...Array.from({ length: 32 }, (_, i) =>
        parseInt(hex.slice(i * 2, i * 2 + 2), 16),
      ),
    ),
  );
}

/** Rotate under a serialized maintenance job. Older mail remains readable.
 * Version one is derived so existing stores need no provisioning on read. */
export async function rotateMailKey(
  storage: DurableObjectStorage,
  env: Env,
  owner: UserId,
) {
  const kv = storage.kv,
    previous = versionOf(kv),
    next = previous + 1;
  const wrapping = await importSecretKey(await personalKey(kv, env, owner));
  const value = btoa(
    String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))),
  );
  const sealed = await encryptSecret(wrapping, value, slot(next) + ":" + owner);
  storage.transactionSync(() => {
    if (versionOf(kv) !== previous || kv.get(slot(next)) !== undefined)
      throw new Error("Concurrent mail key rotation");
    kv.put(slot(next), sealed);
    kv.put(ACTIVE, next);
  });
  return next;
}

/** Keep unwrapped keys for this operation only. */
export async function mailKeys(kv: SyncKvStorage, env: Env, owner: UserId) {
  const root = await personalKey(kv, env, owner),
    version = versionOf(kv);
  async function load(v: number) {
    // Keep writes on the version stamped into the record, but allow a
    // long-lived reader to observe a later committed rotation.
    if (!Number.isSafeInteger(v) || v < 1 || v > versionOf(kv))
      throw new Error("Unknown mail key version");
    if (v === 1) return derive(root, "mail-key:1:" + owner);
    const sealed = kv.get(slot(v));
    if (!(sealed instanceof Uint8Array)) throw new Error("Missing mail key");
    return decryptSecret(
      await importSecretKey(root),
      sealed,
      slot(v) + ":" + owner,
    );
  }
  const keys = new Map<number, Promise<CryptoKey>>();
  function key(v: number) {
    const cached = keys.get(v);
    if (cached) return cached;
    const found = load(v)
      .then(importSecretKey)
      .catch((error: unknown) => {
        keys.delete(v);
        throw error;
      });
    keys.set(v, found);
    return found;
  }
  function context(v: number, kind: string, id: string) {
    return JSON.stringify([owner, v, kind, id]);
  }
  return {
    owner,
    version,
    senderTag(scope: string, sender: string) {
      return signHmacHex(
        root,
        JSON.stringify(["sender-rule", owner, scope, sender]),
      );
    },
    async seal(kind: string, id: string, value: string) {
      return new Uint8Array(
        await encryptSecret(
          await key(version),
          value,
          context(version, kind, id),
        ),
      ).buffer;
    },
    async open(v: number, kind: string, id: string, box: ArrayBuffer) {
      return decryptSecret(
        await key(v),
        new Uint8Array(box),
        context(v, kind, id),
      );
    },
    async file(path: string, v = version) {
      if (!path.startsWith(owner + "/"))
        throw new Error("File outside personal store");
      return {
        version: v,
        secret: await derive(await load(v), context(v, "file", path)),
      };
    },
  };
}
export type MailKeys = Awaited<ReturnType<typeof mailKeys>>;
