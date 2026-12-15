// Never store a user-entered sender as a hosted rule key. The tag is stable
// across rotations, while the reversible copy uses a versioned mail key.
import { z } from "zod";
import type { MailKeys } from "./mail-keys";

export const SenderBox = z.object({
  version: z.number().int(),
  box: z.instanceof(ArrayBuffer),
});
export type SenderBox = z.infer<typeof SenderBox>;
export type SealedSender = SenderBox & { tag: string };

export async function sealSender(
  keys: MailKeys,
  scope: string,
  sender: string,
): Promise<SealedSender> {
  const tag = await keys.senderTag(scope, sender);
  const box = await keys.seal("sender-rule", scope + ":" + tag, sender);
  return { tag, version: keys.version, box };
}

export async function openSender(
  keys: MailKeys,
  scope: string,
  tag: string,
  record: SenderBox,
) {
  return keys.open(
    record.version,
    "sender-rule",
    scope + ":" + tag,
    record.box,
  );
}
