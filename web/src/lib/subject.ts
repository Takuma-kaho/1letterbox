// How a received mail's subject is shown to the user. The stored subject has
// codes replaced with a note for agents ("[hidden: use get_code]"). The list
// shows a short mark in the user's language instead; the opened mail shows
// the subject as it arrived.
// See docs/04_design/02_internal/01_data_structure.md「3-19. `mails`」
import { AGENT_MESSAGES } from "../../../src/shared/messages";
import { t, type Locale } from "./i18n";

export function screenSubject(locale: Locale, subject: string): string {
  return subject.replaceAll(
    AGENT_MESSAGES.A16,
    t(locale, "mail.hiddenCodeMark"),
  );
}
