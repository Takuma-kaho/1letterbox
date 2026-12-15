// File capabilities for one store, including list, ranged reads and batch deletion.
// See docs/04_design/02_internal/00_internal_design.md「2-4. ホスティング版で追加する構成（案）」
import type { UserId } from "../shared/ids";
import { encryptBytes, decryptBytes, importSecretKey } from "../shared/crypto";
import { getDataStore, tenantOf } from "./data-store";

export type FileStore = Pick<R2Bucket, "list" | "delete"> & {
  get(
    key: string,
    options?: { range?: R2Range },
  ): Promise<Pick<R2ObjectBody, "body" | "arrayBuffer" | "size"> | null>;
  put(key: string, value: ArrayBuffer): Promise<R2Object | null>;
};

/** Expose only the methods used by shared operations. Check an entire batch before writing. */
export function personalFiles(
  bucket: R2Bucket,
  id: UserId,
  keyFor?: (
    path: string,
    version?: number,
  ) => Promise<{ version: number; secret: string }>,
): FileStore {
  const prefix = id + "/";
  function check(key: string) {
    if (!key.startsWith(prefix)) throw new Error("File outside personal store");
    return key;
  }
  function mailKey(path: string, version?: number) {
    if (!keyFor) throw new Error("Missing file encryption");
    return keyFor(path, version);
  }
  const isMail = (path: string) =>
    check(path).startsWith(prefix + "m_") || path.startsWith(prefix + "out/");
  return {
    async get(key, options) {
      if (!isMail(key)) return bucket.get(key, options);
      // Authenticate the entire object before exposing even a range.
      const object = await bucket.get(key);
      if (!object) return null;
      const version = Number(object.customMetadata?.mailVersion);
      const { secret } = await mailKey(key, version);
      const bytes = await decryptBytes(
        await importSecretKey(secret),
        new Uint8Array(await object.arrayBuffer()),
        key,
      );
      const range = options?.range;
      const offset =
        range && "suffix" in range
          ? Math.max(0, bytes.byteLength - range.suffix)
          : (range?.offset ?? 0);
      const length = range && "length" in range ? range.length : undefined;
      const body = range
        ? bytes.slice(
            offset,
            length === undefined ? undefined : offset + length,
          )
        : bytes;
      return {
        get body() {
          return new Blob([body]).stream();
        },
        arrayBuffer: () => Promise.resolve(body),
        size: bytes.byteLength,
      };
    },
    async put(key, value) {
      if (!isMail(key)) return bucket.put(key, value);
      const { secret, version } = await mailKey(key);
      const box = await encryptBytes(
        await importSecretKey(secret),
        new Uint8Array(value),
        key,
      );
      return bucket.put(key, box, {
        customMetadata: { mailVersion: String(version) },
      });
    },
    async delete(keys) {
      await bucket.delete(Array.isArray(keys) ? keys.map(check) : check(keys));
    },
    async list(options) {
      return bucket.list({
        ...options,
        prefix: check(options?.prefix ?? prefix),
      });
    },
  };
}

/** A hosted entry must have been scoped before it asks for any files. */
export function filesFor(env: Env): FileStore {
  const tenant = tenantOf(env);
  return tenant.edition === "hosted"
    ? personalFiles(env.FILES, tenant.user_id, (path, v) =>
        getDataStore(env).mailFileKey(path, v),
      )
    : env.FILES;
}
