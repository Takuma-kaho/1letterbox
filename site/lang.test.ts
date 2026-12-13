// Choosing the website's language folder for a visitor.
import { afterEach, describe, expect, it } from "vitest";
import {
  dirFor,
  dirOfPath,
  languageRedirect,
  pickLanguage,
  resetLangPages,
} from "./lang";

const PAGES = { en: ["/", "/contact/"], ko: ["/"], "zh-hant": ["/"] };

function fakeAssets(): Fetcher {
  return {
    fetch: () => Promise.resolve(Response.json(PAGES)),
    connect: () => {
      throw new Error("not used");
    },
  };
}

function visit(path: string, headers: Record<string, string> = {}) {
  return languageRedirect(
    new Request(`https://1letterbox.com${path}`, { headers }),
    fakeAssets(),
  );
}

afterEach(() => {
  resetLangPages();
});

describe("site language", () => {
  it("maps language tags to folders, Chinese by script or region", () => {
    expect(dirFor("ja-JP")).toBe("");
    expect(dirFor("en-GB")).toBe("en");
    expect(dirFor("zh-TW")).toBe("zh-hant");
    expect(dirFor("zh-Hant-HK")).toBe("zh-hant");
    expect(dirFor("zh-CN")).toBe("zh-hans");
    expect(dirFor("zh")).toBe("zh-hans");
    expect(dirFor("it")).toBeNull();
    expect(dirOfPath("/ko/contact/")).toBe("ko");
    expect(dirOfPath("/contact/")).toBeNull();
  });

  it("picks the first supported language by preference, English for others, Japanese without a header", () => {
    expect(pickLanguage("fr-CA,fr;q=0.9,en;q=0.8")).toBe("fr");
    expect(pickLanguage("en;q=0.5,ja;q=0.9")).toBe("");
    expect(pickLanguage("it-IT,de;q=0.7")).toBe("de");
    expect(pickLanguage("it-IT,nl;q=0.8")).toBe("en");
    expect(pickLanguage(null)).toBe("");
    expect(pickLanguage("*")).toBe("");
  });

  it("sends a visitor to the same page in their language, keeping the query", async () => {
    const r = await visit("/contact/?from=x", {
      "Accept-Language": "en-US,en;q=0.9",
    });
    expect(r?.status).toBe(302);
    expect(r?.headers.get("Location")).toBe("/en/contact/?from=x");
    expect(r?.headers.get("Vary")).toContain("Cookie");
  });

  it("follows the language chosen in the menu over the browser's", async () => {
    const toKo = await visit("/", {
      Cookie: "a=1; lang=ko",
      "Accept-Language": "en",
    });
    expect(toKo?.headers.get("Location")).toBe("/ko/");
    expect(
      await visit("/", { Cookie: "lang=ja", "Accept-Language": "en" }),
    ).toBeNull();
  });

  it("leaves alone untranslated pages, language folders, assets, and APIs", async () => {
    const ko = { "Accept-Language": "ko" };
    expect(await visit("/contact/", ko)).toBeNull();
    expect(await visit("/en/", { "Accept-Language": "ko" })).toBeNull();
    expect(await visit("/assets/lp.css", ko)).toBeNull();
    expect(await visit("/api/contact", ko)).toBeNull();
    expect(await visit("/", { "Accept-Language": "ja,en;q=0.8" })).toBeNull();
  });
});
