import { describe, expect, it } from "vitest";
import { htmlToText, parseMailContent } from "./mail-content";

function raw(text: string): Uint8Array {
  return new TextEncoder().encode(text.replace(/\n/g, "\r\n"));
}

describe("parseMailContent", () => {
  it("reads a plain text mail, with the sender in lower case and links in the text", async () => {
    const content = await parseMailContent(
      raw(`From: Shop <No-Reply@Shop.Example>
To: a@agent.example.com
Subject: Welcome
Message-ID: <m1@shop.example>
In-Reply-To: <o1@agent.example.com>
References: <o0@agent.example.com> <o1@agent.example.com>
List-Unsubscribe: <https://shop.example/u>

Hello. See https://shop.example/start
`),
    );
    expect(content).toMatchObject({
      from: "no-reply@shop.example",
      subject: "Welcome",
      text: "Hello. See https://shop.example/start\n",
      links: [
        {
          text: "https://shop.example/start",
          href: "https://shop.example/start",
        },
      ],
      message_id: "<m1@shop.example>",
      in_reply_to: "<o1@agent.example.com>",
      references: ["<o0@agent.example.com>", "<o1@agent.example.com>"],
      is_bulk: true,
      is_automatic: true,
      attachments: [],
    });
  });

  it("decodes a Japanese mail in ISO-2022-JP", async () => {
    // "認証コード" in the subject (encoded word) and "コードは123456です" in the body.
    const content = await parseMailContent(
      raw(`From: a@example.jp
Subject: =?ISO-2022-JP?B?GyRCRyc+WiUzITwlSRsoQg==?=
Content-Type: text/plain; charset=ISO-2022-JP
Content-Transfer-Encoding: base64

GyRCJTMhPCVJJE8bKEIxMjM0NTYbJEIkRyQ5GyhC
`),
    );
    expect(content.subject).toBe("認証コード");
    expect(content.text.trim()).toBe("コードは123456です");
  });

  it("turns an HTML-only mail into text and keeps link targets", async () => {
    const content = await parseMailContent(
      raw(`From: a@example.com
Content-Type: text/html; charset=utf-8

<html><head><style>p{}</style></head><body><p>Hi &amp; welcome</p><script>alert(1)</script><a href="https://example.com/login?t=1">Sign in</a></body></html>
`),
    );
    expect(content.text).toBe(
      "Hi & welcome\nSign in (https://example.com/login?t=1)",
    );
    expect(content.links).toContainEqual({
      text: "Sign in",
      href: "https://example.com/login?t=1",
    });
  });

  it("returns attachments with their bytes, and no sender for an address group", async () => {
    const content = await parseMailContent(
      raw(`From: Team: a@example.com, b@example.com;
Content-Type: multipart/mixed; boundary="b"

--b
Content-Type: text/plain

Body
--b
Content-Type: application/pdf; name="a.pdf"
Content-Disposition: attachment; filename="a.pdf"
Content-Transfer-Encoding: base64

JVBERg==
--b--
`),
    );
    expect(content.from).toBe("");
    expect(content.attachments).toEqual([
      {
        name: "a.pdf",
        type: "application/pdf",
        bytes: new TextEncoder().encode("%PDF"),
      },
    ]);
  });
});

describe("htmlToText", () => {
  it("decodes number entities and drops links that are not web links", () => {
    expect(
      htmlToText(
        `<a href='mailto:a@example.com'>Mail</a> &#26085;&#x672C; &bogus;`,
      ),
    ).toEqual({ text: "Mail 日本 &bogus;", links: [] });
  });

  it("puts a bare link target in the text once", () => {
    expect(
      htmlToText(`<a href=https://example.com/x>https://example.com/x</a>`),
    ).toEqual({
      text: "https://example.com/x",
      links: [{ text: "https://example.com/x", href: "https://example.com/x" }],
    });
  });
});
