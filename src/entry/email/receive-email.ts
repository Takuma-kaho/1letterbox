// The email entry: mail that Email Routing sends to the Worker.
// See docs/04_design/02_internal/02_external_interface.md「4. メールの受信（Email Routing）」
import { receiveMail } from "../../ops/receive/receive-mail";

/** Text sent back to the sender when a mail is refused. It says nothing about why. */
const REFUSAL = "No such address";

/** The parts of a received message this entry uses. */
export type ReceivedMessage = Pick<
  ForwardableEmailMessage,
  "to" | "raw" | "setReject"
>;

export async function receiveEmail(
  message: ReceivedMessage,
  env: Env,
): Promise<void> {
  const outcome = await receiveMail(env, {
    to: message.to,
    raw: message.raw,
  });
  if (outcome.kind === "refused") message.setReject(REFUSAL);
}
