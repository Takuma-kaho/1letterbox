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
