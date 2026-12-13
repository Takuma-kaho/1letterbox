// A waiter for tests that moves a fake clock instead of waiting for real.
import type { WakeKey, Waiter } from "../../src/shared/types";
import type { FakeClock } from "./clock";

/**
 * Each wait first runs `onWait`, where a test can change the store and wake
 * keys, as another call would during a real wait. If nothing woke the call,
 * the clock moves to the end of the wait and the wait times out.
 */
export class FakeWaiter implements Waiter {
  readonly #clock: FakeClock;
  readonly #listeners = new Map<WakeKey, Set<() => void>>();
  /** Every wait, in order: the keys and how long it would wait. */
  readonly waits: { keys: readonly WakeKey[]; ms: number }[] = [];
  onWait: ((keys: readonly WakeKey[], ms: number) => unknown) | null = null;

  constructor(clock: FakeClock) {
    this.#clock = clock;
  }

  waitFor(keys: readonly WakeKey[], ms: number): Promise<boolean> {
    this.waits.push({ keys, ms });
    let isWoken = false;
    const onWake = () => {
      isWoken = true;
    };
    for (const key of keys) {
      const set = this.#listeners.get(key) ?? new Set();
      set.add(onWake);
      this.#listeners.set(key, set);
    }
    return (async () => {
      await this.onWait?.(keys, ms);
      for (const key of keys) this.#listeners.get(key)?.delete(onWake);
      if (isWoken) return true;
      this.#clock.advance(ms);
      return false;
    })();
  }

  wake(key: WakeKey): void {
    for (const onWake of [...(this.#listeners.get(key) ?? [])]) onWake();
  }
}
