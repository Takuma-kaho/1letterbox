import { describe, expect, it } from "vitest";
import de from "../../locales/de.json";
import en from "../../locales/en.json";
import es from "../../locales/es.json";
import fr from "../../locales/fr.json";
import ja from "../../locales/ja.json";
import ko from "../../locales/ko.json";
import pt from "../../locales/pt.json";
import zhHans from "../../locales/zh-Hans.json";
import zhHant from "../../locales/zh-Hant.json";
import {
  LOCALES,
  codeText,
  formatMessage,
  messageBody,
  pickLocale,
  screenText,
} from "./i18n";

describe("pickLocale", () => {
  it("picks the first supported language by preference", () => {
    expect(pickLocale("ja-JP,ja;q=0.9,en;q=0.8")).toBe("ja");
    expect(pickLocale("it-IT,en;q=0.5,ja;q=0.9")).toBe("ja");
    expect(pickLocale("en-US")).toBe("en");
    expect(pickLocale("fr-FR")).toBe("fr");
    expect(pickLocale("pt-BR")).toBe("pt");
    expect(pickLocale("de-AT,de;q=0.9")).toBe("de");
    expect(pickLocale("ko-KR")).toBe("ko");
    expect(pickLocale("es-419")).toBe("es");
  });

  it("tells Simplified from Traditional Chinese", () => {
    expect(pickLocale("zh-CN")).toBe("zh-Hans");
    expect(pickLocale("zh")).toBe("zh-Hans");
    expect(pickLocale("zh-Hans-CN")).toBe("zh-Hans");
    expect(pickLocale("zh-TW")).toBe("zh-Hant");
    expect(pickLocale("zh-HK")).toBe("zh-Hant");
    expect(pickLocale("zh-Hant")).toBe("zh-Hant");
  });

  it("reads every stored language setting back as itself", () => {
    for (const locale of LOCALES) expect(pickLocale(locale)).toBe(locale);
  });

  it("falls back to English for unknown languages, a missing header, or q=0", () => {
    expect(pickLocale("it-IT")).toBe("en");
    expect(pickLocale(null)).toBe("en");
    expect(pickLocale("ja;q=0")).toBe("en");
  });
});

describe("screenText and messageBody", () => {
  it("return the text in the language", () => {
    expect(screenText("ja", "login.github")).toBe("GitHubでログイン");
    expect(messageBody("en", "E02")).toBe(
      "Cannot connect. Wait a moment, then try again.",
    );
  });

  it("return the key or ID when there is no text, so a missing text is easy to see", () => {
    expect(screenText("ja", "no.such.key")).toBe("no.such.key");
    expect(messageBody("ja", "X99")).toBe("X99");
  });
});

/** Every `{name}` a text takes, sorted. */
function params(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? "").sort();
}

/** Each file's texts as flat "section.key" entries. */
function flat(file: {
  messages: Record<string, Record<string, string>>;
  codes: Record<string, string>;
  screens: Record<string, string>;
}): Map<string, string> {
  const entries = new Map<string, string>();
  for (const [id, parts] of Object.entries(file.messages))
    for (const [part, text] of Object.entries(parts))
      entries.set(`messages.${id}.${part}`, text);
  for (const [key, text] of Object.entries(file.codes))
    entries.set(`codes.${key}`, text);
  for (const [key, text] of Object.entries(file.screens))
    entries.set(`screens.${key}`, text);
  return entries;
}

const FILES = {
  ja,
  en,
  "zh-Hans": zhHans,
  "zh-Hant": zhHant,
  ko,
  es,
  pt,
  fr,
  de,
};

describe("the nine locale files", () => {
  // Japanese is the source (FL1). Each language has exactly its texts, with
  // the same `{name}` parts, so no text falls back to English or the key.
  const source = flat(ja);
  for (const locale of LOCALES) {
    it(`${locale} has the same texts as ja.json, with the same parameters`, () => {
      const own = flat(FILES[locale]);
      expect([...own.keys()].sort()).toEqual([...source.keys()].sort());
      for (const [key, text] of source) {
        const translated = own.get(key) ?? "";
        expect(translated.trim(), key).not.toBe("");
        expect(params(translated), key).toEqual(params(text));
      }
    });
  }

  it("names each language in that language", () => {
    expect(codeText("en", "locale.de")).toBe("Deutsch");
    expect(codeText("ja", "locale.zh-Hant")).toBe("繁體中文");
  });

  it("formats in each language", () => {
    expect(formatMessage("ko", "W05", { agent: "Muse" })).toContain("Muse");
    expect(formatMessage("zh-Hans", "W05", { agent: "Muse" })).toContain(
      "Muse",
    );
  });
});
