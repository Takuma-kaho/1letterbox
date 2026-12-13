import { describe, expect, it } from "vitest";
import { AddressId, WaitId, newId } from "../shared/ids";
import type { WakeKey } from "../shared/types";
import { Waiters } from "./waiters";

const address: WakeKey = `address:${newId(AddressId)}`;
const wait: WakeKey = `wait:${newId(WaitId)}`;

describe("Waiters", () => {
  it("resolves true when a key it listens on is woken", async () => {
    const waiters = new Waiters();
    const waiting = waiters.waitFor([address, wait], 5_000);
    waiters.wake(wait);
    expect(await waiting).toBe(true);
    expect(waiters.size).toBe(0);
  });

  it("does not miss a wake that comes right after it starts listening", async () => {
    const waiters = new Waiters();
    // Wake before anything is awaited, as a call woken by another request
    // in the same turn would be.
    const waiting = waiters.waitFor([address], 5_000);
    waiters.wake(address);
    expect(await waiting).toBe(true);
  });

  it("resolves false when the time is up, and stops listening", async () => {
    const waiters = new Waiters();
    expect(await waiters.waitFor([address], 10)).toBe(false);
    expect(waiters.size).toBe(0);
  });

  it("ignores keys it does not listen on", async () => {
    const waiters = new Waiters();
    const waiting = waiters.waitFor([address], 20);
    waiters.wake(wait);
    expect(await waiting).toBe(false);
  });

  it("wakes every call waiting for the same key", async () => {
    const waiters = new Waiters();
    const first = waiters.waitFor([address], 5_000);
    const second = waiters.waitFor([address, wait], 5_000);
    expect(waiters.size).toBe(2);
    waiters.wake(address);
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(waiters.size).toBe(0);
  });
});
