import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { rawMailStream } from "../../../test/helpers/mail";
import { receiveEmail, type ReceivedMessage } from "./receive-email";

function message(to: string) {
  const setReject = vi.fn<(reason: string) => void>();
  const mail: ReceivedMessage = {
    to,
    raw: rawMailStream("Subject: Hi\r\n\r\nBody"),
    setReject,
  };
  return { mail, setReject };
}

describe("receiveEmail", () => {
  it("refuses a mail to an unknown address, without saying why", async () => {
    const { mail, setReject } = message("nobody@agent.example.com");
    await receiveEmail(mail, env);
    expect(setReject).toHaveBeenCalledWith("No such address");
  });
});
