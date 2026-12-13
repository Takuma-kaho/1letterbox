// Text shown to people, by message ID or screen key, in the user's language.
// English is used when a language or a text is missing.
// See docs/04_design/02_internal/00_internal_design.md「7. メッセージの持ち方」 and
// docs/04_design/01_external/05_file_spec.md「3. FL1 訳した文のファイル」
import { z } from "zod";
import de from "../../locales/de.json";
import en from "../../locales/en.json";
import es from "../../locales/es.json";
import fr from "../../locales/fr.json";
import ja from "../../locales/ja.json";
import ko from "../../locales/ko.json";
import pt from "../../locales/pt.json";
import zhHans from "../../locales/zh-Hans.json";
import zhHant from "../../locales/zh-Hant.json";

const LocaleFile = z.object({
  messages: z.record(z.string(), z.record(z.string(), z.string())),
  codes: z.record(z.string(), z.string()),
  screens: z.record(z.string(), z.string()),
});
type LocaleFile = z.infer<typeof LocaleFile>;

/** The nine languages of screens and notices (N8). */
export const LOCALES = [
  "ja",
  "en",
  "zh-Hans",
  "zh-Hant",
  "ko",
  "es",
  "pt",
  "fr",
  "de",
] as const;
export type Locale = (typeof LOCALES)[number];

const FILES: Record<Locale, LocaleFile> = {
  ja: LocaleFile.parse(ja),
  en: LocaleFile.parse(en),
  "zh-Hans": LocaleFile.parse(zhHans),
  "zh-Hant": LocaleFile.parse(zhHant),
  ko: LocaleFile.parse(ko),
  es: LocaleFile.parse(es),
  pt: LocaleFile.parse(pt),
  fr: LocaleFile.parse(fr),
  de: LocaleFile.parse(de),
};

/** Chinese language tags written in Traditional characters. Other Chinese is Simplified. */
const TRADITIONAL_TAGS = ["zh-hant", "zh-tw", "zh-hk", "zh-mo"];

/** The language for one lower-case tag, such as "pt-br" or "zh-tw". */
function localeOfTag(tag: string): Locale | undefined {
  const base = tag.split("-")[0];
  if (base === "zh")
    return TRADITIONAL_TAGS.some((t) => tag === t || tag.startsWith(`${t}-`))
      ? "zh-Hant"
      : "zh-Hans";
  return LOCALES.find((locale) => locale === base);
}

/**
 * The first supported language in an Accept-Language header, or English.
 * A stored setting such as "zh-Hans" is read the same way.
 */
export function pickLocale(acceptLanguage: string | null): Locale {
  const wanted = (acceptLanguage ?? "")
    .split(",")
    .map((part) => {
      const [tag = "", ...params] = part.trim().split(";");
      const q = params
        .map((p) => /^q=([\d.]+)$/.exec(p.trim())?.[1])
        .find((v) => v !== undefined);
      return { tag: tag.toLowerCase(), q: q === undefined ? 1 : Number(q) };
    })
    .filter((item) => item.tag !== "" && item.q > 0)
    .sort((a, b) => b.q - a.q);
  for (const { tag } of wanted) {
    const match = localeOfTag(tag);
    if (match !== undefined) return match;
  }
  return "en";
}

/** A screen text by key. */
export function screenText(locale: Locale, key: string): string {
  return FILES[locale].screens[key] ?? FILES.en.screens[key] ?? key;
}

/** One part of a message (body, title, and so on) by message ID. */
export function messageBody(locale: Locale, id: string, part = "body"): string {
  return (
    FILES[locale].messages[id]?.[part] ?? FILES.en.messages[id]?.[part] ?? id
  );
}

/** Format a message with `{param}` substitutions. */
export function formatMessage(
  locale: Locale,
  id: string,
  params?: Readonly<Record<string, string | number>>,
  part = "body",
): string {
  let text = messageBody(locale, id, part);
  if (params === undefined) return text;
  for (const [key, value] of Object.entries(params)) {
    text = text.replaceAll(`{${key}}`, String(value));
  }
  return text;
}

/** Display label for a code definition value (for example `agent_status.active`). */
export function codeText(locale: Locale, key: string): string {
  return FILES[locale].codes[key] ?? FILES.en.codes[key] ?? key;
}
