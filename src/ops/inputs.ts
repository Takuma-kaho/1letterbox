// Input shapes shared by several operations.
// See docs/04_design/02_internal/02_external_interface.md「3-2. ツールの共通の決まり」
import { z } from "zod";
import { RequestKey } from "../shared/screen-api";

export { RequestKey };

/** How many items a list returns. */
export const Limit = z.number().int().min(1).max(100).default(20);

const CursorBody = z.object({ at: z.number().int(), id: z.string() });

/** Make the cursor that points after the given item. The agent passes it back as it is. */
export function encodeCursor(at: number, id: string): string {
  return btoa(JSON.stringify({ at, id }))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

/** A cursor from encodeCursor. Anything else is invalid input. */
export const Cursor = z.string().transform((text, ctx) => {
  try {
    const parsed = CursorBody.safeParse(
      JSON.parse(atob(text.replaceAll("-", "+").replaceAll("_", "/"))),
    );
    if (parsed.success) return parsed.data;
  } catch {
    // Fall through to the issue below.
  }
  ctx.addIssue({ code: "custom", message: "Invalid cursor." });
  return z.NEVER;
});
