// Finding verification codes and login links in a mail, and hiding them in
// the text agents read. A code is given only through get_code, so it never
// reaches an agent without the checks of that tool.
// The rules are proposals (internal design 9) to be tuned with real mail:
// - A code is 4 to 8 letters and digits with at least one digit, near a word
//   such as "code", 認証, 验证码, 인증번호, código or Bestätigungscode (the
//   nine languages of the screens). Hyphens and spaces between digit groups
//   are dropped (123-456 is 123456). Full-width digits are read as digits.
//   Years such as 2026 are not codes.
// - A login link is a link whose target looks like signing in or confirming,
//   in a mail that has such words. Only mails whose sender is verified give
//   login links, so a spoofed mail cannot hand an agent a link to follow.
// See docs/04_design/02_internal/03_processing_logic.md「3-4. 取り出しと保存（store）」
import { AGENT_MESSAGES } from "../../shared/messages";
import type { MailLink } from "./mail-content";

export const HIDDEN = AGENT_MESSAGES.A16;

const AUTH_WORDS = new RegExp(
  [
    // English, and the start of verify / verificación / vérification / Verifizierung
    "v[eé]rifi",
    "passcode",
    "one[- ]time",
    "\\botp\\b",
    "\\bpin\\b",
    "security code",
    "\\bcode\\b",
    "sign[- ]?in",
    "log[- ]?in",
    // Spanish, Portuguese, French
    "c[oó]digo",
    "confirma[cç][aã]o",
    "connexion",
    // German compounds, where "code" is not a word of its own. Listed, so
    // "Postcode" or "Barcode" are not auth words.
    "(?:bestätigungs|sicherheits|verifizierungs|anmelde|zugangs|einmal|aktivierungs|freigabe)code",
    "anmeld",
    // Japanese
    "コード",
    "認証",
    "確認番号",
    "ワンタイム",
    "パスコード",
    "暗証",
    "ログイン",
    // Chinese (Simplified, Traditional) and Korean
    "验证",
    "驗證",
    "校验码",
    "動態碼",
    "动态码",
    "인증",
    "보안 ?코드",
    "코드",
  ].join("|"),
  "gi",
);
const LOGIN_TARGET =
  /log-?in|sign-?in|\bauth|verif|confirm|magic|token|otp|passwordless|activate|reset/i;
const URL_IN_TEXT = /\bhttps?:\/\/[^\s<>"'\])]+/gi;
const GROUPED_DIGITS =
  /(?<![A-Za-z0-9])\d{2,4}(?:[- ]\d{2,4}){1,3}(?![A-Za-z0-9])/g;
const TOKEN = /(?<![A-Za-z0-9])[A-Za-z0-9]{4,8}(?![A-Za-z0-9])/g;
/** How far after an auth word a code may start, and how far before. */
const AFTER = 100;
const BEFORE = 40;

export type FoundCode = { value: string; written: string };

export function hasAuthWords(text: string): boolean {
  return new RegExp(AUTH_WORDS.source, "i").test(text);
}

/**
 * Full-width letters and digits (１２３, used in Japanese mail) as ASCII.
 * Each is one character either way, so positions stay the same.
 */
function halfWidth(text: string): string {
  return text.replace(/[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0xfee0),
  );
}

/**
 * The first code near an auth word, or null. `value` is the code in ASCII;
 * `written` is as it stands in the text, so it can be hidden there.
 * Before `digitsOnlyBefore` (the subject), only digits count as a code.
 */
export function findCode(text: string, digitsOnlyBefore = 0): FoundCode | null {
  // Blank out URLs, keeping positions, so parts of a link are never a code.
  const plain = halfWidth(text).replace(URL_IN_TEXT, (url) =>
    " ".repeat(url.length),
  );
  const candidates = [
    ...[...plain.matchAll(GROUPED_DIGITS)].map((m) => ({
      at: m.index,
      ascii: m[0],
    })),
    ...[...plain.matchAll(TOKEN)].map((m) => ({ at: m.index, ascii: m[0] })),
  ]
    .map((c) => ({
      at: c.at,
      written: text.slice(c.at, c.at + c.ascii.length),
      value: c.ascii.replace(/[- ]/g, ""),
    }))
    .filter(
      (c) =>
        c.value.length >= 4 &&
        c.value.length <= 8 &&
        /\d/.test(c.value) &&
        !/^(19|20)\d{2}$/.test(c.value) &&
        (c.at >= digitsOnlyBefore || /^\d+$/.test(c.value)),
    )
    .sort((a, b) => a.at - b.at);
  for (const word of plain.matchAll(AUTH_WORDS)) {
    const start = word.index;
    const end = start + word[0].length;
    const after = candidates.find((c) => c.at >= end && c.at <= end + AFTER);
    const before = candidates
      .filter((c) => c.at + c.written.length <= start && c.at >= start - BEFORE)
      .at(-1);
    const found = after ?? before;
    if (found !== undefined)
      return { value: found.value, written: found.written };
  }
  return null;
}

/**
 * The code of a mail, from its subject and text. In the subject, only digits
 * count: services put digit codes there, while a name with a number in it
 * (SEC04, ST11, a ticket number) is common in subjects and is not a code.
 */
export function findMailCode(subject: string, text: string): FoundCode | null {
  return findCode(`${subject}\n${text}`, subject.length);
}

/** Targets of the login links of a mail. Only for a verified sender. */
export function findLoginLinks(
  text: string,
  links: readonly MailLink[],
  senderVerified: boolean,
): string[] {
  if (!senderVerified || !hasAuthWords(text)) return [];
  const targets = new Set<string>();
  for (const link of links) {
    let path: string;
    try {
      const url = new URL(link.href);
      path = `${url.pathname}${url.search}`;
    } catch {
      continue;
    }
    if (LOGIN_TARGET.test(path)) targets.add(link.href);
  }
  return [...targets];
}

/** The text with every given value replaced by the hidden marker, longest first. */
export function hideValues(text: string, values: readonly string[]): string {
  let out = text;
  for (const value of [...new Set(values)].sort(
    (a, b) => b.length - a.length,
  )) {
    if (value === "") continue;
    out = out.split(value).join(HIDDEN);
  }
  return out;
}
