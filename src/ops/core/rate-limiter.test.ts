import { describe, expect, it } from "vitest";
import { FakeClock } from "../../../test/helpers/clock";
import { RateLimiter } from "./rate-limiter";

describe("RateLimiter", () => {
  it("allows calls up to the limit in a minute, then asks to wait", () => {
    const clock = new FakeClock();
    const limiter = new RateLimiter(clock);
    for (let i = 0; i < 3; i++) expect(limiter.take("cred", 3)).toBe(0);
    expect(limiter.take("cred", 3)).toBe(60);
  });

  it("says how many seconds remain until the oldest call leaves the minute", () => {
    const clock = new FakeClock();
    const limiter = new RateLimiter(clock);
    limiter.take("cred", 1);
    clock.advance(45_500);
    expect(limiter.take("cred", 1)).toBe(15);
  });

  it("allows a call again exactly one minute after the oldest call", () => {
    const clock = new FakeClock();
    const limiter = new RateLimiter(clock);
    limiter.take("cred", 1);
    clock.advance(59_999);
    expect(limiter.take("cred", 1)).toBe(1);
    clock.advance(1);
    expect(limiter.take("cred", 1)).toBe(0);
  });

  it("does not count refused calls", () => {
    const clock = new FakeClock();
    const limiter = new RateLimiter(clock);
    limiter.take("cred", 1);
    for (let i = 0; i < 5; i++) limiter.take("cred", 1);
    clock.advance(60_000);
    expect(limiter.take("cred", 1)).toBe(0);
  });

  it("counts each key apart", () => {
    const limiter = new RateLimiter(new FakeClock());
    expect(limiter.take("a", 1)).toBe(0);
    expect(limiter.take("b", 1)).toBe(0);
    expect(limiter.take("a", 1)).toBeGreaterThan(0);
  });
});
