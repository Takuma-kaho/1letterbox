import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { withAppDb } from "../../test/helpers/app";
import { PIPELINE_RETRIES } from "../shared/config";
import { AddressId, MailId, newId } from "../shared/ids";
import type { MailJob } from "../shared/mail-job";
import {
  handleQueueBatch,
  type StageHandler,
  type StageHandlers,
} from "./handle-queue-batch";

afterEach(() => {
  vi.restoreAllMocks();
});

function job(overrides: Partial<MailJob> = {}): MailJob {
  const mailId = newId(MailId);
  return {
    stage: "verify",
    raw_key: `usr_x/${mailId}/raw`,
    address_id: newId(AddressId),
    received_at: 1_000,
    mail_id: mailId,
    ...overrides,
  };
}

function message(body: unknown, attempts = 1) {
  const ack = vi.fn<() => void>();
  const retry = vi.fn<() => void>();
  const msg: Message<unknown> = {
    id: "msg-1",
    timestamp: new Date(0),
    body,
    attempts,
    ack,
    retry,
  };
  return { msg, ack, retry };
}

function stagesWith(handler: StageHandler): StageHandlers {
  return { verify: handler, store: handler, notify: handler };
}

describe("handleQueueBatch", () => {
  it("runs the job's stage, queues the job it returns, and acks", async () => {
    const send = vi.spyOn(env.MAIL_QUEUE, "send");
    const current = job();
    const next = { ...current, stage: "store" as const, sender_verified: true };
    const handler = vi.fn<StageHandler>().mockResolvedValue(next);
    const { msg, ack, retry } = message(current);
    await handleQueueBatch({ messages: [msg] }, env, stagesWith(handler));
    expect(handler).toHaveBeenCalledWith(env, current);
    expect(send).toHaveBeenCalledWith(next);
    expect(ack).toHaveBeenCalledOnce();
    expect(retry).not.toHaveBeenCalled();
  });

  it("acks without queueing when the stage says the mail is done", async () => {
    const send = vi.spyOn(env.MAIL_QUEUE, "send");
    const { msg, ack } = message(job({ stage: "notify" }));
    await handleQueueBatch(
      { messages: [msg] },
      env,
      stagesWith(() => Promise.resolve(null)),
    );
    expect(send).not.toHaveBeenCalled();
    expect(ack).toHaveBeenCalledOnce();
  });

  it("retries a failed stage while retries are left", async () => {
    const { msg, ack, retry } = message(job(), PIPELINE_RETRIES);
    await handleQueueBatch(
      { messages: [msg] },
      env,
      stagesWith(() => Promise.reject(new Error("down"))),
    );
    expect(retry).toHaveBeenCalledOnce();
    expect(ack).not.toHaveBeenCalled();
  });

  it("gives up after the last retry, and logs only the stage and the kind of error", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const failed = job({ stage: "store" });
    const { msg, ack, retry } = message(failed, PIPELINE_RETRIES + 1);
    await handleQueueBatch(
      { messages: [msg] },
      env,
      stagesWith(() => Promise.reject(new TypeError("secret body text"))),
    );
    expect(ack).toHaveBeenCalledOnce();
    expect(retry).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(
      JSON.stringify({
        event: "mail_stage_failed",
        stage: "store",
        count: PIPELINE_RETRIES + 1,
        error_name: "TypeError",
      }),
    );
    // Home warns about it (W10): a system log row with the mail's ID only.
    const rows = await withAppDb((db) =>
      db.all(
        z.object({ actor: z.string(), result: z.string() }),
        `SELECT actor, result FROM audit_logs WHERE "action" = 'mail_failed' AND target_id = ?`,
        failed.mail_id,
      ),
    );
    expect(rows).toEqual([{ actor: "system", result: "raw_kept" }]);
  });

  it("drops a job in an unknown shape without running a stage", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const handler = vi.fn<StageHandler>();
    const { msg, ack, retry } = message({ stage: "verify", raw_key: 1 });
    await handleQueueBatch({ messages: [msg] }, env, stagesWith(handler));
    expect(handler).not.toHaveBeenCalled();
    expect(ack).toHaveBeenCalledOnce();
    expect(retry).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(
      JSON.stringify({ event: "mail_job_invalid" }),
    );
  });

  it("handles every message of the batch", async () => {
    const first = message(job());
    const second = message(job());
    await handleQueueBatch(
      { messages: [first.msg, second.msg] },
      env,
      stagesWith(() => Promise.resolve(null)),
    );
    expect(first.ack).toHaveBeenCalledOnce();
    expect(second.ack).toHaveBeenCalledOnce();
  });
});
