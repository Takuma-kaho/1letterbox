// The verify stage: decide whether the sender of a received mail is verified.
// Forwarded personal mail is checked with ARC: the chain must be valid and
// sealed last by the connected mail service, whose recorded DMARC result is
// used. A valid chain also shows that forwarding works, so the connection is
// marked as received, and connected if it was waiting.
// See docs/04_design/02_internal/03_processing_logic.md「3-2. 送信元の確認（verify）」
import { filesFor } from "../../store/personal-files";
import { lookupTxt } from "../../external/dns";
import { systemClock, type Clock } from "../../shared/clock";
import { logEvent } from "../../shared/logger";
import type { MailJob } from "../../shared/mail-job";
import { getDataStore } from "../../store/data-store";
import { getFile } from "../../store/files";
import { inspectArc } from "./arc";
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
  lease?: string,
): Promise<MailJob> {
  const next: MailJob = { ...job, stage: "store" };
  const raw = await getFile(filesFor(env), job.raw_key);
  // The entry stored it, so a missing raw mail is an error to retry.
  if (raw === null) throw new Error("The raw mail is missing.");
  const now = deps.clock.now();
  if (job.connection_id !== undefined) {
    const arc = await inspectArc(parseMail(raw), SEALER_OF_GMAIL, {
      lookupTxt: deps.lookupTxt,
      now,
    });
    if (!arc.ok) {
      // Which check failed, so a forward that never connects can be traced.
      logEvent("arc_failed", {
        arc_failure: arc.failure,
        count: arc.sets,
        ...(arc.instance === undefined ? {} : { instance: arc.instance }),
      });
      return { ...next, sender_verified: false };
    }
    await getDataStore(env).markConnectionReceived(
      job.connection_id,
      now,
      job.mail_id,
      lease,
    );
    return { ...next, sender_verified: arc.check.sender_verified };
  }
  const verified = await isSenderVerified(raw, {
    lookupTxt: deps.lookupTxt,
    now,
  });
  return { ...next, sender_verified: verified };
}
