import { slotHeaders, checkSlot } from "../lib/browser-slot";
import {
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";
import { z } from "zod";
export function hosted() {
  return (
    document.querySelector('meta[name="edition"]')?.getAttribute("content") ===
    "hosted"
  );
}
export async function request<T>(
  schema: z.ZodType<T>,
  path: string,
  input?: unknown,
) {
  const result = await fetch(path, {
    cache: "no-store",
    headers: slotHeaders(),
    ...(input === undefined
      ? {}
      : {
          method: "POST",
          headers: { ...slotHeaders(), "Content-Type": "application/json" },
          body: JSON.stringify(input),
        }),
  });
  checkSlot(result);
  if (!result.ok) throw Error("Request refused");
  return schema.parse(await result.json());
}
export const Outcome = z.object({
  url: z.string().optional(),
  backup: z.string().nullish(),
});
export async function passkey(
  action: "enable" | "disable" | "login" | "replace",
  recovery?: string,
) {
  const create = action === "enable" || action === "replace";
  const { options } = await request(
    z.object({ options: z.looseObject({ challenge: z.string() }) }),
    "/auth/options",
    { action },
  );
  // The browser helper converts binary IDs even without native JSON codecs.
  const creation = z.looseObject({
    challenge: z.string(),
    user: z.object({
      name: z.string(),
      displayName: z.string(),
      id: z.string(),
    }),
    rp: z.looseObject({ name: z.string() }),
    pubKeyCredParams: z.array(
      z.object({ alg: z.number(), type: z.literal("public-key") }),
    ),
  });
  const response = create
    ? await startRegistration({ optionsJSON: creation.parse(options) })
    : await startAuthentication({ optionsJSON: options });
  return request(Outcome, "/auth/verify", { response, recovery });
}

// Dispatch under the same lock so a second tab sends the updated cookies.
// The server also checks the tab's slot and guards concurrent store writes.
export function withBrowserSelection<T>(run: () => Promise<T>): Promise<T> {
  return navigator.locks
    ? navigator.locks.request("1letterbox-account", run)
    : run();
}

export async function confirmBrowserSelection() {
  if (!slotHeaders()["X-1LB-Slot"]) return;
  try {
    await withBrowserSelection(() =>
      request(z.object({ ok: z.literal(true) }), "/auth/accounts", "confirm"),
    );
  } catch {
    // A stale tab reloads via checkSlot. Recover offline sessions on reconnect.
  }
}
