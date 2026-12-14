// Reply detection for incoming mails: links a reply back to the sent outgoing
// mail so the sending agent can read the reply even outside manual view rules.
// See docs/04_design/02_internal/03_processing_logic.md「5. 返信の見分け方」
import { REPLY_WINDOW_MS } from "../../shared/config";
import type { OutgoingMailId } from "../../shared/ids";
import type { Db } from "../../store/db";
import { findMail } from "../../store/mails";
import { listSentCandidatesSince } from "../../store/outgoing-mails";

const SUBJECT_PREFIX = /^(?:(?:re|fwd?|返信|転送)\s*[:：]\s*)+/iu;

/** Strip leading reply/forward prefixes repeatedly and trim surrounding whitespace. */
export function normalizeSubject(subject: string): string {
  let current = subject.trim();
  while (SUBJECT_PREFIX.test(current)) {
    current = current.replace(SUBJECT_PREFIX, "").trim();
  }
  return current;
}

function normalizeMessageId(value: string): string {
  const trimmed = value.trim();
  if (trimmed === "") return "";
  return trimmed.replace(/^<+|>+$/g, "");
}

export type IncomingReplyInput = {
  from: string;
  subject: string;
  sender_verified: boolean;
  in_reply_to: string | null;
  references: readonly string[];
  received_at: number;
};

/**
 * Find the most recently sent outgoing mail that this incoming mail replies to.
 *
 * Rules (processing logic 5):
 * 1. Candidate outgoing mails: status = 'sent', sent within 30 days, and
 *    incoming.from appears in candidate.to or candidate.cc.
 * 2. Header match: incoming In-Reply-To or References matches either the
 *    candidate's Message-ID or the Message-ID of the mail the candidate replied to.
 * 3. Subject fallback: if no header match and sender_verified is true, match
 *    by normalized subject.
 * 4. Ties go to the most recently sent candidate.
 */
export function findReplyTarget(
  db: Db,
  incoming: IncomingReplyInput,
): OutgoingMailId | null {
  const sender = incoming.from.trim().toLowerCase();
  if (sender === "") return null;

  const sinceMs = incoming.received_at - REPLY_WINDOW_MS;
  const candidates = listSentCandidatesSince(db, sinceMs).filter((row) =>
    [...row.to, ...row.cc].some((addr) => addr.toLowerCase() === sender),
  );
  if (candidates.length === 0) return null;

  const headerIds = new Set<string>();
  if (incoming.in_reply_to !== null) {
    const id = normalizeMessageId(incoming.in_reply_to);
    if (id !== "") headerIds.add(id);
  }
  for (const ref of incoming.references) {
    const id = normalizeMessageId(ref);
    if (id !== "") headerIds.add(id);
  }

  // Rule 1: match by In-Reply-To / References against sent or replied-to Message-ID.
  if (headerIds.size > 0) {
    for (const candidate of candidates) {
      const sentId = normalizeMessageId(candidate.message_id);
      if (sentId !== "" && headerIds.has(sentId)) return candidate.id;
      if (candidate.reply_to_mail_id !== null) {
        const original = findMail(db, candidate.reply_to_mail_id);
        const originalId =
          original?.message_id === null || original?.message_id === undefined
            ? ""
            : normalizeMessageId(original.message_id);
        if (originalId !== "" && headerIds.has(originalId)) return candidate.id;
      }
    }
  }

  // Rule 2: subject match only when the sender is verified.
  if (!incoming.sender_verified) return null;
  const targetSubject = normalizeSubject(incoming.subject);
  if (targetSubject === "") return null;
  for (const candidate of candidates) {
    if (normalizeSubject(candidate.subject) === targetSubject) {
      return candidate.id;
    }
  }
  return null;
}
