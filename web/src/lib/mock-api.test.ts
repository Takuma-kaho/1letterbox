import { describe, expect, it } from "vitest";
import { makeRequestKey } from "./api";
import { createMockScreenApiClient } from "./mock-api";

const FIXED_CLOCK = { now: () => 1_796_350_000_000 };

describe("createMockScreenApiClient", () => {
  it("returns contract-valid summary, approvals, addresses, and mail lists", async () => {
    const api = createMockScreenApiClient(FIXED_CLOCK);
    const summary = await api.call("get_home_summary", {});
    expect(summary.kind).toBe("result");
    if (summary.kind !== "result") return;
    expect(summary.result.status).toBe("ok");
    expect(summary.result.data?.pending_approval_count).toBe(3);
    expect(summary.result.data?.quarantined_count).toBe(1);
    expect(summary.result.data?.warnings).toHaveLength(1);

    const sent = await api.call("list_all_mails", { tab: "sent" });
    expect(sent.kind).toBe("result");
    if (sent.kind === "result") {
      expect(sent.result.data?.mails).toHaveLength(2);
      const firstSentId = sent.result.data?.mails[0]?.mail_id;
      if (firstSentId !== undefined) {
        const readSent = await api.call("read_any_mail", {
          mail_id: firstSentId,
        });
        expect(readSent.kind).toBe("result");
        if (readSent.kind === "result") {
          expect(readSent.result.data?.direction).toBe("sent");
        }
      }
    }

    const addresses = await api.call("list_addresses", {});
    expect(addresses.kind).toBe("result");
    if (addresses.kind === "result") {
      expect(addresses.result.data?.addresses.length).toBe(3);
    }

    const mails = await api.call("list_all_mails", { tab: "quarantine" });
    expect(mails.kind).toBe("result");
    if (mails.kind === "result") {
      expect(mails.result.data?.mails).toHaveLength(1);
    }

    const inbox = await api.call("list_all_mails", { tab: "inbox" });
    expect(inbox.kind).toBe("result");
    if (inbox.kind === "result" && inbox.result.data?.mails[0] !== undefined) {
      const id = inbox.result.data.mails[0].mail_id;
      const blocked = await api.call("read_any_mail", { mail_id: id });
      expect(blocked.kind).toBe("result");
      if (blocked.kind === "result") {
        expect(blocked.result.data?.has_blocked_images).toBe(true);
        expect(blocked.result.data?.sanitized_html).not.toContain("<script");
        expect(blocked.result.data?.sanitized_html).not.toContain("<img");
      }
      const allowed = await api.call("read_any_mail", {
        mail_id: id,
        allow_external_images: true,
      });
      expect(allowed.kind).toBe("result");
      if (allowed.kind === "result") {
        expect(allowed.result.data?.has_blocked_images).toBe(false);
        expect(allowed.result.data?.sanitized_html).toContain("<img");
      }
    }
  });

  it("mutates state across approvals, agents, addresses, and quarantine operations", async () => {
    const api = createMockScreenApiClient(FIXED_CLOCK);
    const summary = await api.call("get_home_summary", {});
    if (summary.kind !== "result" || summary.result.data === undefined) return;

    const firstApproval = summary.result.data.approvals[0];
    expect(firstApproval).toBeDefined();
    if (firstApproval !== undefined) {
      const approved = await api.call("approve", {
        approval_id: firstApproval.approval_id,
      });
      expect(approved.kind === "result" && approved.result.message_id).toBe(
        "I02",
      );
    }

    const registered = await api.call("register_agent", { name: "New-Agent" });
    expect(registered.kind === "result" && registered.result.message_id).toBe(
      "I06",
    );

    const addrs = await api.call("list_addresses", {});
    if (addrs.kind === "result" && addrs.result.data?.addresses[0]) {
      const addressId = addrs.result.data.addresses[0].address_id;
      const paused = await api.call("pause_address", {
        address_id: addressId,
        request_key: makeRequestKey(),
      });
      expect(paused.kind === "result" && paused.result.message_id).toBe("I01");
    }

    const qMails = await api.call("list_all_mails", { tab: "quarantine" });
    if (qMails.kind === "result" && qMails.result.data?.mails[0]) {
      const mailId = qMails.result.data.mails[0].mail_id;
      const discarded = await api.call("discard_quarantined", {
        mail_id: mailId,
      });
      expect(discarded.kind === "result" && discarded.result.message_id).toBe(
        "I12",
      );
      const restored = await api.call("restore_quarantined", {
        mail_id: mailId,
      });
      expect(restored.kind === "result" && restored.result.status).toBe("ok");
    }
  });
});
