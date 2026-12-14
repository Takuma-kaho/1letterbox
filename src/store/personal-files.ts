// File capabilities for one store, including list, ranged reads and batch deletion.
// See docs/04_design/02_internal/00_internal_design.md「2-4. ホスティング版で追加する構成（案）」
import type { UserId } from "../shared/ids";
import { tenantOf } from "./data-store";

export type FileStore = Pick<R2Bucket, "list" | "delete"> & {
  get(
    key: string,
    options?: Pick<R2GetOptions, "range">,
  ): Promise<R2ObjectBody | null>;
  put(key: string, value: ArrayBuffer): Promise<R2Object | null>;
};

/** Expose only the methods used by shared operations. Check an entire batch before writing. */
export function personalFiles(bucket: R2Bucket, id: UserId): FileStore {
  const prefix = id + "/";
  function check(key: string) {
    if (!key.startsWith(prefix)) throw new Error("File outside personal store");
    return key;
  }
  return {
    async get(key, options) {
      return bucket.get(check(key), options);
    },
    async put(key, value) {
      return bucket.put(check(key), value);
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
    ? personalFiles(env.FILES, tenant.user_id)
    : env.FILES;
}
