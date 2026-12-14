// Counts calls per connection (MCP) or per screen login (screen API) over the
// last minute. The counts are kept in memory in the data store. There is one
// store, so every call is counted in the same place. If the store restarts,
// the counts start again from zero, which only happens after it was idle.
// See docs/04_design/02_internal/00_internal_design.md「5. リクエストの共通の流れ」
import type { Clock } from "../../shared/clock";

const WINDOW_MS = 60_000;

export class RateLimiter {
  readonly #clock: Clock;
  readonly #calls = new Map<string, number[]>();

  constructor(clock: Clock) {
    this.#clock = clock;
  }

  /**
   * Count a call for the key. Returns 0 if it is allowed, or the seconds to
   * wait if the key already made `limit` calls in the last minute.
   * Calls that are refused are not counted.
   */
  take(key: string, limit: number): number {
    const now = this.#clock.now();
    const recent = (this.#calls.get(key) ?? []).filter(
      (at) => at > now - WINDOW_MS,
    );
    const oldest = recent[0];
    if (recent.length >= limit && oldest !== undefined) {
      this.#calls.set(key, recent);
      return Math.max(1, Math.ceil((oldest + WINDOW_MS - now) / 1000));
    }
    recent.push(now);
    this.#calls.set(key, recent);
    return 0;
  }
}
