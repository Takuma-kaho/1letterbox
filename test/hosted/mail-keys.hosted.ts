import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { beforeAll, expect, it } from "vitest";
import { storeName } from "../../src/store/data-store";
import { mailKeys, rotateMailKey } from "../../src/store/mail-keys";
import { account, personal, setup } from "./fixtures";

beforeAll(async () => {
  await setup();
});
it("SEC20 binds versions to the owner, record, purpose and exact object", async () => {
  const a = await account("old"),
    b = await account("other");
  const stub = env.DATA_STORE.getByName(
    storeName({ edition: "hosted", user_id: a.id }),
  );
  const box = await runInDurableObject(stub, async (_, state) => {
    const kv = state.storage.kv,
      first = await mailKeys(kv, env, a.id);
    const box = await first.seal("header", "one", "example");
    await expect(first.open(2, "header", "one", box)).rejects.toThrow(
      "Unknown mail key version",
    );
    expect(await rotateMailKey(state.storage, env, a.id)).toBe(2);
    const second = await mailKeys(kv, env, a.id);
    const fresh = await second.seal("header", "one", "new");
    expect(await second.open(2, "header", "one", fresh)).toBe("new");
    expect(await first.open(2, "header", "one", fresh)).toBe("new");
    expect(await first.file(a.id + "/one", 2)).toEqual(
      await second.file(a.id + "/one"),
    );
    expect(await second.open(1, "header", "one", box)).toBe("example");
    for (const [kind, id] of [
      ["other", "one"],
      ["header", "two"],
    ] as const)
      await expect(second.open(1, kind, id, box)).rejects.toThrow();
    await expect(second.open(2, "header", "one", box)).rejects.toThrow();
    await expect(second.open(3, "header", "one", box)).rejects.toThrow();
    expect(await second.file(a.id + "/one", 1)).toEqual(
      await first.file(a.id + "/one"),
    );
    expect(await second.file(a.id + "/one")).not.toEqual(
      await second.file(a.id + "/two"),
    );
    await expect(second.file(b.id + "/one")).rejects.toThrow();
    kv.delete("mail-key:2");
    await expect(
      (await mailKeys(kv, env, a.id)).seal("header", "one", "value"),
    ).rejects.toThrow();
    return box;
  });
  await personal(b.id, async (_, kv) => {
    await expect(
      (await mailKeys(kv, env, b.id)).open(1, "header", "one", box),
    ).rejects.toThrow();
  });
});

it("SEC20 refuses to reuse a key slot or silently reset corrupt version state", async () => {
  const a = await account("rotation");
  const stub = env.DATA_STORE.getByName(
    storeName({ edition: "hosted", user_id: a.id }),
  );
  await runInDurableObject(stub, async (_, state) => {
    const kv = state.storage.kv;
    kv.put("mail-key:2", "occupied");
    await expect(rotateMailKey(state.storage, env, a.id)).rejects.toThrow(
      "Concurrent",
    );
    expect(kv.get("mail-key:2")).toBe("occupied");
    expect((await mailKeys(kv, env, a.id)).version).toBe(1);
    kv.put("mail-key:active", 0);
    await expect(mailKeys(kv, env, a.id)).rejects.toThrow(
      "Invalid mail key version",
    );
  });
});
