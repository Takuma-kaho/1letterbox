import { describe, expect, it } from "vitest";
import { buildMime, encodeHeaderText } from "./build-mime";

const BASE = {
  from: "someone@personal.example",
  to: ["friend@example.com", "other@example.com"],
  subject: "Hello",
  text: "Hi there.",
  message_id: "<og_1@agent.example.com>",
  date: Date.UTC(2026, 11, 5, 9, 0, 0),
  boundary: "BOUNDARY123",
};

function decodeWords(header: string): string {
  return header
    .split("\r\n ")
    .map((word) => {
      const b64 = /^=\?UTF-8\?B\?(.*)\?=$/.exec(word)?.[1] ?? "";
      return new TextDecoder().decode(
        Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)),
      );
    })
    .join("");
}

describe("buildMime", () => {
  it("builds a plain-text mail with the given Message-ID and threading headers", () => {
    const raw = buildMime({
      ...BASE,
      cc: ["cc@example.com"],
      in_reply_to: "<orig@example.com>",
      references: ["<root@example.com>"],
    });
    expect(raw).toContain("From: someone@personal.example\r\n");
    expect(raw).toContain("To: friend@example.com, other@example.com\r\n");
    expect(raw).toContain("Cc: cc@example.com\r\n");
    expect(raw).toContain("Subject: Hello\r\n");
    expect(raw).toContain("Date: Sat, 05 Dec 2026 09:00:00 +0000\r\n");
    expect(raw).toContain("Message-ID: <og_1@agent.example.com>\r\n");
    expect(raw).toContain("In-Reply-To: <orig@example.com>\r\n");
    expect(raw).toContain(
      "References: <root@example.com> <orig@example.com>\r\n",
    );
    expect(raw).toContain("Content-Type: text/plain; charset=UTF-8\r\n");
    expect(raw).toContain(`\r\n\r\n${btoa("Hi there.")}\r\n`);
    // Only 7-bit text, with CRLF line ends.
    expect(
      [...raw].every((c) => c === "\r" || c === "\n" || (c >= " " && c <= "~")),
    ).toBe(true);
    expect(raw.replaceAll("\r\n", "")).not.toContain("\n");
  });

  it("encodes a subject that is not ASCII without splitting characters", () => {
    const subject =
      "お見積りのご確認について、来週の打ち合わせの前にお願いします";
    const encoded = encodeHeaderText(subject);
    for (const word of encoded.split("\r\n "))
      expect(word.length).toBeLessThanOrEqual(75);
    expect(decodeWords(encoded)).toBe(subject);
  });

  it("puts attachments in multipart/mixed, with a file name that is not ASCII in RFC 2231 form", () => {
    const raw = buildMime({
      ...BASE,
      attachments: [
        {
          filename: "見積.pdf",
          type: "application/pdf",
          content: new Uint8Array([1, 2, 3]),
        },
        {
          filename: 'a"b.txt',
          type: "text/plain",
          content: new Uint8Array([65]),
        },
      ],
    });
    expect(raw).toContain(
      'Content-Type: multipart/mixed; boundary="BOUNDARY123"\r\n',
    );
    expect(raw.split("--BOUNDARY123\r\n")).toHaveLength(4);
    expect(raw).toContain(
      "Content-Disposition: attachment; filename*=UTF-8''%E8%A6%8B%E7%A9%8D.pdf\r\n",
    );
    expect(raw).toContain(
      'Content-Disposition: attachment; filename="a\\"b.txt"\r\n',
    );
    expect(raw).toContain(`\r\n\r\n${btoa("\x01\x02\x03")}\r\n`);
    expect(raw.endsWith("--BOUNDARY123--\r\n")).toBe(true);
  });
});
