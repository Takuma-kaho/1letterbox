// The clock. Code reads the time only through a Clock, so tests can move time
// without waiting.
// See docs/05_development/01_coding_rules.md「5-2. そのほか」

export type Clock = {
  /** Milliseconds since 1970 (UTC). */
  now(): number;
};

export const systemClock: Clock = {
  now: () => Date.now(),
};
