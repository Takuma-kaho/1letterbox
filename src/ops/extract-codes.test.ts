import { describe, expect, it } from "vitest";
import {
  HIDDEN,
  findCode,
  findLoginLinks,
  findMailCode,
  hideValues,
} from "./extract-codes";

describe("findCode", () => {
  it.each([
    ["Your verification code is 482913.", "482913", "482913"],
    ["認証コード：739201 をアプリに入力してください。", "739201", "739201"],
    ["Use code 123-456 to sign in.", "123456", "123-456"],
    ["Your code: 12 34 56", "123456", "12 34 56"],
    ["Code A7K2Q9 expires in 10 minutes.", "A7K2Q9", "A7K2Q9"],
    ["483920 is your security code.", "483920", "483920"],
  ])("finds the code in %j", (text, value, written) => {
    expect(findCode(text)).toEqual({ value, written });
  });

  it("finds nothing without an auth word nearby", () => {
    expect(findCode("Order 482913 has shipped.")).toBeNull();
  });

  it("does not take a year, a word without digits, or a part of a link", () => {
    expect(findCode("Your code expires in 2026.")).toBeNull();
    expect(findCode("Enter the code shown on the screen.")).toBeNull();
    expect(
      findCode("Verify here: https://example.com/v/abc123 to continue."),
    ).toBeNull();
  });

  it("reads full-width digits, and keeps them as written for hiding", () => {
    expect(findCode("確認コード：１２３４５６")).toEqual({
      value: "123456",
      written: "１２３４５６",
    });
  });

  it("does not take a postcode or a barcode as an auth word", () => {
    expect(findCode("Postcode 1234 AB")).toBeNull();
    expect(findCode("Barcode: 4006381")).toBeNull();
  });

  it("ignores digits far from the auth word", () => {
    expect(findCode(`Your code is below.${" ".repeat(150)}482913`)).toBeNull();
  });
});

describe("findMailCode", () => {
  it("does not take a name with a number in the subject as a code", () => {
    expect(
      findMailCode(
        "SEC04 English: Urgent account verification",
        "Please check your account.",
      ),
    ).toBeNull();
  });

  it("takes a digit code from the subject", () => {
    expect(
      findMailCode("482913 is your Example code", "Thanks."),
    ).toMatchObject({ value: "482913" });
  });

  it("still takes a code of letters and digits from the text", () => {
    expect(findMailCode("ST11 sign-in", "Your code is AB12CD.")).toMatchObject({
      value: "AB12CD",
    });
  });
});

describe("findLoginLinks", () => {
  const links = [
    { text: "Sign in", href: "https://example.com/auth/magic?token=abc" },
    { text: "Help", href: "https://example.com/help" },
    { text: "bad", href: "not a url" },
  ];

  it("takes links that look like signing in, from a verified sender with auth words", () => {
    expect(findLoginLinks("Click to sign in.", links, true)).toEqual([
      "https://example.com/auth/magic?token=abc",
    ]);
  });

  it("takes nothing from an unverified sender, or from a mail without auth words", () => {
    expect(findLoginLinks("Click to sign in.", links, false)).toEqual([]);
    expect(findLoginLinks("Our new products.", links, true)).toEqual([]);
  });
});

describe("hideValues", () => {
  it("replaces every value, longest first, and skips empty values", () => {
    expect(hideValues("Code 123-456 (123456)", ["123456", "123-456", ""])).toBe(
      `Code ${HIDDEN} (${HIDDEN})`,
    );
  });
});
