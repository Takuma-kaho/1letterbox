// Browser i18n helpers delegating to src/shared/i18n.ts so screen text and
// messages always come from locales/*.json.
import {
  codeText,
  formatMessage,
  pickLocale,
  screenText,
  type Locale,
} from "../../../src/shared/i18n";

export type { Locale };

export function detectLocale(): Locale {
  if (typeof navigator === "undefined") return "en";
  return pickLocale(navigator.language);
}

export function t(
  locale: Locale,
  key: string,
  params?: Readonly<Record<string, string | number>>,
): string {
  let text = screenText(locale, key);
  if (params === undefined) return text;
  for (const [name, value] of Object.entries(params)) {
    text = text.replaceAll(`{${name}}`, String(value));
  }
  return text;
}

export function msg(
  locale: Locale,
  id: string,
  params?: Readonly<Record<string, string | number>>,
  part = "body",
): string {
  return formatMessage(locale, id, params, part);
}

export function codeLabel(
  locale: Locale,
  group: string,
  value: string,
): string {
  return codeText(locale, `${group}.${value}`);
}
