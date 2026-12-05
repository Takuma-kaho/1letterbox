// The verify stage: decide whether the sender of a received mail is verified.
// Forwarded personal mail is checked with ARC: the chain must be valid and
// sealed last by the connected mail service, whose recorded DMARC result is
// used. A valid chain also shows that forwarding works, so the connection is
// marked as received, and connected if it was waiting.
// See docs/04_design/02_internal/03_processing_logic.md「3-2. 送信元の確認（verify）」
import { lookupTxt } from "../external/dns";
import { systemClock, type Clock } from "../shared/clock";
import type { MailJob } from "../shared/mail-job";
import { getDataStore } from "../store/data-store";
import { getFile } from "../store/files";
import { checkArc } from "./arc";
import type { KeyLookup } from "./dkim";
import { isSenderVerified, parseMail } from "./dkim";

export type VerifyDeps = { lookupTxt: KeyLookup; clock: Clock };

const DEFAULT_DEPS: VerifyDeps = { lookupTxt, clock: systemClock };

/** The domain that seals mail forwarded by each mail service. */
const SEALER_OF_GMAIL = "google.com";

/** Run the verify stage. Returns the job for the store stage. */
export async function verifyMail(
  env: Env,
  job: MailJob,
  deps: VerifyDeps = DEFAULT_DEPS,
): Promise<MailJob> {
  const next: MailJob = { ...job, stage: "store" };
  const raw = await getFile(env.FILES, job.raw_key);
  // The entry stored it, so a missing raw mail is an error to retry.
  if (raw === null) throw new Error("The raw mail is missing.");
  const now = deps.clock.now();
  if (job.connection_id !== undefined) {
    const arc = await checkArc(parseMail(raw), SEALER_OF_GMAIL, {
      lookupTxt: deps.lookupTxt,
      now,
    });
    if (arc === null) return { ...next, sender_verified: false };
    await getDataStore(env).markConnectionReceived(job.connection_id, now);
    return { ...next, sender_verified: arc.sender_verified };
  }
  const verified = await isSenderVerified(raw, {
    lookupTxt: deps.lookupTxt,
    now,
  });
  return { ...next, sender_verified: verified };
}
