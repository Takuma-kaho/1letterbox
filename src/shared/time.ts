// Times are milliseconds inside the code and the store, and ISO 8601 text in
// the input and output of operations.
// See docs/05_development/01_coding_rules.md「4. 型」
import { z } from "zod";

/** Milliseconds (UTC) as ISO 8601 text, as 2026-11-23T05:00:00.000Z. */
export function toIso(ms: number): string {
  return new Date(ms).toISOString();
}

/** An ISO 8601 date and time in the input, read as milliseconds. */
export const IsoTime = z.iso
  .datetime({ offset: true })
  .transform((text) => Date.parse(text));
