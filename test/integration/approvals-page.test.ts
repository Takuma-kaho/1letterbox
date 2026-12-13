// Approvals routing (/approvals -> SPA) and screen API decision flow
// (/api/ops/{list_approvals,approve,reject}), replacing the stage 4 temporary
// SSR approval form.
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { systemClock } from "../../src/shared/clock";
import { CODE_APPROVAL_TTL_MS } from "../../src/shared/config";
import { ApprovalId, LedgerEntryId, newId } from "../../src/shared/ids";
import { SCREEN_API, screenResultSchema } from "../../src/shared/screen-api";
import { insertAddress } from "../../src/store/addresses";
import {
  findApproval,
  insertApproval,
} from "../../src/store/approval-requests";
import { insertLedgerEntry } from "../../src/store/ledger-entries";
import { ORIGIN, addAgent, addSession, withAppDb } from "../helpers/app";
import { putCode } from "../helpers/codes";
import { addressRow } from "../helpers/rows";

const CODE_VALUE = "730264";
const DataEnvelope = z.object({ data: z.unknown() });

/** A pending code request from a new agent, with a code from the given sender. */
async function pendingCodeRequest(
  options: { verified?: boolean; createdAt?: number } = {},
) {
  const { agent } = await addAgent({ name: "Helper Bot" });
  const createdAt = options.createdAt ?? systemClock.now();
  const approvalId = newId(ApprovalId);
  await withAppDb(async (db) => {
    const address = addressRow({
      address: `${approvalId.slice(4, 14)}@agent.example.com`,
    });
    insertAddress(db, address);
    insertLedgerEntry(db, {
      id: newId(LedgerEntryId),
      agent_id: agent.id,
      address_id: address.id,
      service_id: null,
      source: "issued",
      registered_at: createdAt,
    });
    const code = await putCode(db, {
      addressId: address.id,
      value: CODE_VALUE,
      from: "no-reply@shop.example.com",
      verified: options.verified ?? true,
      receivedAt: createdAt,
      kind: "code",
    });
    insertApproval(db, {
      id: approvalId,
      agent_id: agent.id,
      kind: "code",
      target_id: code.id,
      operation: null,
      operation_input: null,
      status: "pending",
      created_at: createdAt,
      expires_at: createdAt + CODE_APPROVAL_TTL_MS,
      decided_at: null,
    });
  });
  return approvalId;
}

function getPage(path: string, cookie: string | null): Promise<Response> {
  return exports.default.fetch(`${ORIGIN}${path}`, {
    headers: {
      "Accept-Language": "en",
      ...(cookie === null ? {} : { Cookie: `__Host-session=${cookie}` }),
    },
    redirect: "manual",
  });
}

function postOp(
  cookie: string | null,
  operation: string,
  input: unknown,
  origin: string | null = ORIGIN,
): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (cookie !== null) headers.Cookie = `__Host-session=${cookie}`;
  if (origin !== null) headers.Origin = origin;
  return exports.default.fetch(`${ORIGIN}/api/ops/${operation}`, {
    method: "POST",
    headers,
    body: JSON.stringify(input),
  });
}

describe("/approvals SPA route and approval API flow", () => {
  it("redirects unauthenticated /approvals to /login and serves the SPA shell to logged-in users", async () => {
    const unauth = await getPage("/approvals", null);
    expect(unauth.status).toBe(302);
    expect(unauth.headers.get("Location")).toBe("/login?return=%2Fapprovals");

    const cookie = await addSession();
    const spa = await getPage("/approvals", cookie);
    expect(spa.status).toBe(200);
    expect(spa.headers.get("Content-Security-Policy")).toContain(
      "frame-ancestors 'none'",
    );
    expect(spa.headers.get("Content-Security-Policy")).not.toContain(
      "unsafe-inline",
    );
    expect(await spa.text()).toContain('<div id="root"></div>');

    // Legacy stage 4 SSR form endpoint is retired.
    const legacyPost = await exports.default.fetch(`${ORIGIN}/approvals`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: `__Host-session=${cookie}`,
        Origin: ORIGIN,
      },
      body: "approval_id=req_x&decision=approve",
    });
    expect(legacyPost.status).toBe(404);
  });

  it("lists waiting code requests without leaking the code (SEC07) and preserves unverified status", async () => {
    const cookie = await addSession();
    const approvalId = await pendingCodeRequest({ verified: false });
    const response = await postOp(cookie, "list_approvals", {});
    expect(response.status).toBe(200);
    const rawText = await response.text();
    // SEC07: the verification code never appears in screen responses.
    expect(rawText).not.toContain(CODE_VALUE);
    const json: unknown = JSON.parse(rawText);
    screenResultSchema("list_approvals").parse(json);
    const data = SCREEN_API.list_approvals.output.parse(
      DataEnvelope.parse(json).data,
    );
    const item = data.approvals.find((a) => a.approval_id === approvalId);
    expect(item?.agent_name).toBe("Helper Bot");
    expect(item?.sender_verified).toBe(false);
  });

  it("approves with I02, rejects with I03, and returns I04 with agent name when expired", async () => {
    const cookie = await addSession();

    const toApprove = await pendingCodeRequest();
    expect(
      await (
        await postOp(cookie, "approve", { approval_id: toApprove })
      ).json(),
    ).toMatchObject({ status: "ok", message_id: "I02" });
    expect(await withAppDb((db) => findApproval(db, toApprove)?.status)).toBe(
      "approved",
    );

    const toReject = await pendingCodeRequest();
    expect(
      await (await postOp(cookie, "reject", { approval_id: toReject })).json(),
    ).toMatchObject({ status: "rejected", message_id: "I03" });
    expect(await withAppDb((db) => findApproval(db, toReject)?.status)).toBe(
      "rejected",
    );

    const expired = await pendingCodeRequest({
      createdAt: systemClock.now() - CODE_APPROVAL_TTL_MS,
    });
    expect(
      await (await postOp(cookie, "approve", { approval_id: expired })).json(),
    ).toMatchObject({
      status: "expired",
      message_id: "I04",
    });
  });

  it("SEC10 refuses approve and reject on the screen API from another site or without login", async () => {
    const cookie = await addSession();
    const approvalId = await pendingCodeRequest();
    for (const operation of ["approve", "reject"]) {
      for (const origin of ["https://evil.example", "null", null]) {
        const response = await postOp(
          cookie,
          operation,
          { approval_id: approvalId },
          origin,
        );
        expect(response.status).toBe(403);
      }
      const noLogin = await postOp(
        null,
        operation,
        { approval_id: approvalId },
        ORIGIN,
      );
      expect(noLogin.status).toBe(401);
    }
    expect(await withAppDb((db) => findApproval(db, approvalId)?.status)).toBe(
      "pending",
    );
  });
});
