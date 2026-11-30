import { describe, expect, it } from "vitest";
import { messageBody, pickLocale, screenText } from "./i18n";

describe("pickLocale", () => {
  it("picks the first supported language by preference", () => {
    expect(pickLocale("ja-JP,ja;q=0.9,en;q=0.8")).toBe("ja");
    expect(pickLocale("fr-FR,en;q=0.5,ja;q=0.9")).toBe("ja");
    expect(pickLocale("en-US")).toBe("en");
  });

  it("falls back to English for unknown languages, a missing header, or q=0", () => {
    expect(pickLocale("fr-FR")).toBe("en");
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
