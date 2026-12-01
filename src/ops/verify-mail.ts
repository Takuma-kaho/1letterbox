// The verify stage: decide whether the sender of a received mail is verified.
// Forwarded personal mail is checked with ARC when Gmail comes (#27). Until
// then it counts as not verified.
// See docs/04_design/02_internal/03_processing_logic.md「3-2. 送信元の確認（verify）」
import { lookupTxt } from "../external/dns";
import { systemClock, type Clock } from "../shared/clock";
import type { MailJob } from "../shared/mail-job";
import type { KeyLookup } from "./dkim";
import { isSenderVerified } from "./dkim";
import { getFile } from "../store/files";

export type VerifyDeps = { lookupTxt: KeyLookup; clock: Clock };

const DEFAULT_DEPS: VerifyDeps = { lookupTxt, clock: systemClock };

/** Run the verify stage. Returns the job for the store stage. */
export async function verifyMail(
  env: Env,
  job: MailJob,
  deps: VerifyDeps = DEFAULT_DEPS,
): Promise<MailJob> {
  const next: MailJob = { ...job, stage: "store" };
  if (job.connection_id !== undefined)
    // TODO(#27): check forwarded personal mail with ARC.
    return { ...next, sender_verified: false };
  const raw = await getFile(env.FILES, job.raw_key);
  // The entry stored it, so a missing raw mail is an error to retry.
  if (raw === null) throw new Error("The raw mail is missing.");
  const verified = await isSenderVerified(raw, {
    lookupTxt: deps.lookupTxt,
    now: deps.clock.now(),
  });
  return { ...next, sender_verified: verified };
}
