import { describe, expect, expectTypeOf, it } from "vitest";
import { z } from "zod";
import { AddressId, AgentId, MailId, newId, randomPart } from "./ids";

describe("newId", () => {
  it("makes an ID with the prefix of its kind and 16 lowercase letters or digits", () => {
    expect(newId(AgentId)).toMatch(/^agt_[a-z0-9]{16}$/);
    expect(newId(MailId)).toMatch(/^m_[a-z0-9]{16}$/);
  });

  it("returns the type of its kind, so IDs of different kinds cannot be mixed", () => {
    expectTypeOf(newId(AgentId)).toEqualTypeOf<AgentId>();
    expectTypeOf(newId(AgentId)).not.toEqualTypeOf<AddressId>();
  });

  it("makes a different ID each time", () => {
    const ids = new Set(Array.from({ length: 1000 }, () => newId(AgentId)));
    expect(ids.size).toBe(1000);
  });

  it("throws for a schema that is not an ID schema", () => {
    expect(() => newId(z.string())).toThrow();
  });
});

describe("ID schemas", () => {
  it("accept an ID of their own kind", () => {
    expect(AgentId.safeParse(newId(AgentId)).success).toBe(true);
  });

  it("reject an ID of another kind", () => {
    expect(AgentId.safeParse(newId(AddressId)).success).toBe(false);
  });

  it("reject a random part that is too short, too long, or has capital letters", () => {
    expect(AgentId.safeParse("agt_abc").success).toBe(false);
    expect(AgentId.safeParse(`agt_${"a".repeat(17)}`).success).toBe(false);
    expect(AgentId.safeParse(`agt_${"A".repeat(16)}`).success).toBe(false);
  });
});

describe("randomPart", () => {
  it("makes text of the asked length from lowercase letters and digits", () => {
    expect(randomPart(40)).toMatch(/^[a-z0-9]{40}$/);
  });

  it("uses every character of the alphabet", () => {
    const seen = new Set(randomPart(5000));
    expect(seen.size).toBe(36);
  });
});
