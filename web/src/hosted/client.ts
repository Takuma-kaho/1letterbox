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
    ...(input === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        }),
  });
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
  // Native WebAuthn codecs validate the complete options including binary IDs.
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
  const credential = create
    ? await navigator.credentials.create({
        publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(
          creation.parse(options),
        ),
      })
    : await navigator.credentials.get({
        publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options),
      });
  if (!(credential instanceof PublicKeyCredential))
    throw Error("Verification cancelled");
  return request(Outcome, "/auth/verify", {
    response: credential.toJSON(),
    recovery,
  });
}
