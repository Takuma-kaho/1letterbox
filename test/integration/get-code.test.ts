// get_code in the real data store: a waiting call is woken by the notify
// stage of a mail, instead of waiting out its 30 seconds.
import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { notifyMail } from "../../src/ops/notifications/notify-mail";
import { systemClock } from "../../src/shared/clock";
import { AddressId, MailId, newId } from "../../src/shared/ids";
import { openDb } from "../../src/store/db";
import { addAgent } from "../helpers/app";
import { putCode } from "../helpers/codes";
import type { DataStore } from "../../src/worker";

describe("get_code with the notify stage", () => {
  it(
    "returns the code as soon as the notify stage wakes the address",
    { timeout: 20_000 },
    async () => {
      const { agent, key } = await addAgent();
      const stub = env.DATA_STORE.getByName("main");
      const outcome = await runInDurableObject(
        stub,
        async (instance: DataStore, state) => {
          const db = openDb(state.storage);
          const call = (operation: string, input: unknown) =>
            instance.execute({
              channel: "mcp",
              credential: { method: "key", key },
              operation,
              input,
            });
          const created = z
            .object({
              result: z.object({ data: z.object({ address_id: AddressId }) }),
            })
            .parse(
              await call("create_address", {
                service: "Notify test",
                request_key: "key-create",
              }),
            );
          const addressId = created.result.data.address_id;
          await call("register_service", {
            service: "Notify test",
            address_id: addressId,
            sender_domains: ["notify.example.com"],
            request_key: "key-register",
          });
          db.run(
            "INSERT INTO confirm_settings (agent_id, service_id, mode) SELECT ?, id, 'none' FROM services WHERE name = ?",
            agent.id,
            "Notify test",
          );
          const startedAt = systemClock.now();
          const waiting = call("get_code", {
            service: "Notify test",
            request_key: "key-get-0001",
          });
          // A mail arrives a moment later, and its notify stage runs.
          await new Promise((resolve) => setTimeout(resolve, 200));
          await putCode(db, {
            addressId,
            value: "564738",
            from: "no-reply@notify.example.com",
            verified: true,
            receivedAt: systemClock.now(),
            kind: "code",
          });
          await notifyMail(env, {
            stage: "notify",
            raw_key: "test/raw",
            address_id: addressId,
            received_at: systemClock.now(),
            mail_id: newId(MailId),
            sender_verified: true,
          });
          return {
            result: await waiting,
            elapsed: systemClock.now() - startedAt,
          };
        },
      );
      expect(outcome.result).toMatchObject({
        kind: "result",
        result: { status: "ok", data: { value: "564738" } },
      });
      // Woken, not timed out after 30 seconds.
      expect(outcome.elapsed).toBeLessThan(10_000);
    },
  );
});
