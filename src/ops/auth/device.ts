// Local to one account. A provider login is required before any device challenge.
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type WebAuthnCredential,
} from "@simplewebauthn/server";
import { z } from "zod";
import { randomPart, type UserId } from "../../shared/ids";
import { sha256Hex } from "../../shared/crypto";
import { systemClock } from "../../shared/clock";
import { SESSION_TTL_MS } from "../../shared/config";

const basic = z.object({
  id: z.string(),
  rawId: z.string(),
  type: z.literal("public-key"),
  clientExtensionResults: z.object({}),
  authenticatorAttachment: z.enum(["platform", "cross-platform"]).nullish(),
});
const assertion = basic.extend({
  response: z.object({
    clientDataJSON: z.string(),
    authenticatorData: z.string(),
    signature: z.string(),
    userHandle: z.string().nullish(),
  }),
});
const registration = basic.extend({
  response: z.object({
    clientDataJSON: z.string(),
    attestationObject: z.string(),
    transports: z.array(z.string().min(1).max(32)).max(16).optional(),
  }),
});
export const DEVICE = "device:v1";
type Saved = { credential: WebAuthnCredential; backup: string };
export function device(kv: SyncKvStorage) {
  return kv.get<Saved>(DEVICE);
}
export async function challenge(
  kv: SyncKvStorage,
  origin: string,
  id: UserId,
  create: boolean,
  displayName?: string | null,
) {
  const rpID = new URL(origin).hostname;
  const saved = device(kv);
  if (create) {
    const name = displayName?.trim() || `1LetterBox · ${id.slice(-6)}`;
    return generateRegistrationOptions({
      rpID,
      rpName: "1LetterBox",
      userName: name,
      userDisplayName: name,
      userID: new TextEncoder().encode(id),
      authenticatorSelection: {
        userVerification: "required",
        residentKey: "preferred",
      },
    });
  }
  if (!saved) throw Error("Missing passkey");
  return generateAuthenticationOptions({
    rpID,
    userVerification: "required",
    allowCredentials: [
      {
        id: saved.credential.id,
        ...(saved.credential.transports?.length
          ? { transports: saved.credential.transports }
          : {}),
      },
    ],
  });
}
export async function prove(
  kv: SyncKvStorage,
  origin: string,
  expectedChallenge: string,
  response: unknown,
  action: "enable" | "disable" | "login" | "replace",
  recovery?: string,
  beforeCommit?: () => Promise<void>,
) {
  const saved = device(kv);
  const options = {
    expectedChallenge,
    expectedOrigin: origin,
    expectedRPID: new URL(origin).hostname,
    requireUserVerification: true,
  };
  if (action === "enable" || action === "replace") {
    if (
      action === "enable"
        ? !!saved
        : !saved || !recovery || saved.backup !== (await sha256Hex(recovery))
    )
      throw Error("Cannot enroll");
    const {
      authenticatorAttachment,
      response: attestation,
      ...identity
    } = registration.parse(response);
    const { transports, ...payload } = attestation;
    const result = await verifyRegistrationResponse({
      ...options,
      response: {
        ...identity,
        ...(authenticatorAttachment ? { authenticatorAttachment } : {}),
        response: { ...payload, ...(transports?.length ? { transports } : {}) },
      },
    });
    if (!result.verified) throw Error("Registration rejected");
    const backup = randomPart(26);
    const hash = await sha256Hex(backup);
    await beforeCommit?.();
    kv.put(DEVICE, {
      credential: result.registrationInfo.credential,
      backup: hash,
    });
    return backup;
  }
  if (!saved) throw Error("No key");
  const {
    authenticatorAttachment,
    response: signed,
    ...input
  } = assertion.parse(response);
  const { userHandle, ...payload } = signed;
  if (input.id !== saved.credential.id) throw Error("Wrong passkey");
  const result = await verifyAuthenticationResponse({
    ...options,
    credential: saved.credential,
    response: {
      ...input,
      ...(authenticatorAttachment ? { authenticatorAttachment } : {}),
      response: { ...payload, ...(userHandle ? { userHandle } : {}) },
    },
  });
  if (!result.verified) throw Error("Authentication rejected");
  await beforeCommit?.();
  if (action === "disable") kv.delete(DEVICE);
  else
    kv.put(DEVICE, {
      ...saved,
      credential: {
        ...saved.credential,
        counter: result.authenticationInfo.newCounter,
      },
    });
  return null;
}
export async function remember(kv: SyncKvStorage, session: string) {
  const token = randomPart(43);
  kv.put("trusted:" + session, {
    hash: await sha256Hex(token),
    key: device(kv)?.credential.id,
    until: systemClock.now() + SESSION_TTL_MS,
  });
  return token;
}
export async function trusted(
  kv: SyncKvStorage,
  sessions: string[],
  token: string | null,
) {
  if (!token) return false;
  const hash = await sha256Hex(token);
  return sessions.some((id) => {
    const known = kv.get<{ hash: string; key: string; until: number }>(
      "trusted:" + id,
    );
    return (
      known &&
      known.until > systemClock.now() &&
      known.key === device(kv)?.credential.id &&
      known.hash === hash
    );
  });
}
