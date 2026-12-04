import { describe, expect, it, vi } from "vitest";
import {
  buildThreadingHeaders,
  cloudflareEmailSender,
  normalizeMessageId,
} from "./email-service";

describe("email-service (Cloudflare Email Service)", () => {
  it("builds threading headers without Message-ID and caps References at 100", () => {
    expect(buildThreadingHeaders(null, [])).toBeUndefined();

    const headers = buildThreadingHeaders("  msg-2@example.com\r\n", [
      "<msg-1@example.com>",
      "msg-1@example.com",
    ]);
    expect(headers).toEqual({
      "In-Reply-To": "<msg-2@example.com>",
      References: "<msg-1@example.com> <msg-2@example.com>",
    });
    expect(headers).not.toHaveProperty("Message-ID");

    const many = Array.from({ length: 105 }, (_, i) => `<m${i}@example.com>`);
    const capped = buildThreadingHeaders("<m105@example.com>", many);
    const parts = (capped?.References ?? "").split(" ");
    expect(parts).toHaveLength(100);
    expect(parts[0]).toBe("<m6@example.com>");
    expect(parts.at(-1)).toBe("<m105@example.com>");
    expect(normalizeMessageId("abc@example.com")).toBe("<abc@example.com>");
  });

  it("sends plain-text messages with attachments, retries transient rate limits, and returns Cloudflare messageId", async () => {
    const received: EmailMessageBuilder[] = [];
    let calls = 0;
    const binding: SendEmail = {
      send(arg: EmailMessage | EmailMessageBuilder) {
        calls += 1;
        if ("text" in arg) received.push(arg);
        if (calls === 1) {
          return Promise.reject(new Error("429 rate limit exceeded"));
        }
        return Promise.resolve({ messageId: "cf-123@agent.example.com" });
      },
    };
    const sleep = vi.fn(() => Promise.resolve());
    const sender = cloudflareEmailSender(binding, {
      maxRetries: 2,
      retryDelayMs: 10,
      sleep,
    });

    const outcome = await sender.send({
      from: "bot@agent.example.com",
      to: ["alice@example.com"],
      cc: ["bob@example.com"],
      subject: "Hello",
      text: "Plain body only",
      in_reply_to: "<orig@example.com>",
      references: ["<root@example.com>"],
      attachments: [
        {
          filename: "report.txt",
          type: "text/plain",
          content: new TextEncoder().encode("hi"),
        },
      ],
    });

    expect(outcome).toEqual({
      kind: "sent",
      message_id: "<cf-123@agent.example.com>",
    });
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(received[0]).toMatchObject({
      from: "bot@agent.example.com",
      to: ["alice@example.com"],
      cc: ["bob@example.com"],
      subject: "Hello",
      text: "Plain body only",
      headers: {
        "In-Reply-To": "<orig@example.com>",
        References: "<root@example.com> <orig@example.com>",
      },
    });
    expect(received[0]?.html).toBeUndefined();
    expect(received[0]?.attachments).toHaveLength(1);
  });

  it("returns failed immediately on non-retryable send errors", async () => {
    const sleep = vi.fn(() => Promise.resolve());
    const binding: SendEmail = {
      send() {
        return Promise.reject(new Error("recipient rejected"));
      },
    };
    const sender = cloudflareEmailSender(binding, { sleep });
    const outcome = await sender.send({
      from: "bot@agent.example.com",
      to: ["bad@example.com"],
      subject: "Hi",
      text: "Body",
    });
    expect(outcome).toEqual({ kind: "failed" });
    expect(sleep).not.toHaveBeenCalled();
  });
});
