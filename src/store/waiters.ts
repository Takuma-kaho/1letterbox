// Calls waiting inside the data store, for a code to arrive or for an
// approval to be decided. They are held in memory only: the data store is one
// object, so every call and every wake reach the same place. If the object
// restarts, waiting calls end with it, and the agent calls again with its
// request_id, which reads the state from the tables.
// See docs/04_design/02_internal/00_internal_design.md「2-2. データの置き場を1つにする理由」 and
// 「3-3. 外に見せる関数」
import type { WakeKey, Waiter } from "../shared/types";

export class Waiters implements Waiter {
  readonly #listeners = new Map<WakeKey, Set<() => void>>();

  waitFor(keys: readonly WakeKey[], ms: number): Promise<boolean> {
    // The executor of a Promise runs before the constructor returns, so the
    // keys are listened to before the caller can wait on anything.
    return new Promise((resolve) => {
      const done = (woken: boolean) => {
        clearTimeout(timer);
        for (const key of keys) {
          const set = this.#listeners.get(key);
          set?.delete(onWake);
          if (set?.size === 0) this.#listeners.delete(key);
        }
        resolve(woken);
      };
      const onWake = () => {
        done(true);
      };
      for (const key of keys) {
        const set = this.#listeners.get(key) ?? new Set();
        set.add(onWake);
        this.#listeners.set(key, set);
      }
      const timer = setTimeout(() => {
        done(false);
      }, ms);
    });
  }

  wake(key: WakeKey): void {
    for (const onWake of [...(this.#listeners.get(key) ?? [])]) onWake();
  }

  /** How many calls are waiting, for tests. */
  get size(): number {
    return new Set([...this.#listeners.values()].flatMap((set) => [...set]))
      .size;
  }
}
