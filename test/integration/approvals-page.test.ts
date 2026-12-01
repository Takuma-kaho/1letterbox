// The approval page (/approvals): a logged-in user sees the waiting
// requests and decides them with plain forms.
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { APPROVAL_TTL_MS } from "../../src/shared/config";
import { ApprovalId, LedgerEntryId, newId } from "../../src/shared/ids";
import { insertLedgerEntry } from "../../src/store/ledger-entries";
import {
  findApproval,
  insertApproval,
} from "../../src/store/approval-requests";
import { insertAddress } from "../../src/store/addresses";
import { ORIGIN, addAgent, addSession, withAppDb } from "../helpers/app";
import { putCode } from "../helpers/codes";
import { addressRow } from "../helpers/rows";
import { systemClock } from "../../src/shared/clock";

const CODE_VALUE = "730264";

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
      expires_at: createdAt + APPROVAL_TTL_MS,
      decided_at: null,
    });
  });
  return approvalId;
}

function getPage(cookie: string | null, query = ""): Promise<Response> {
  return exports.default.fetch(`${ORIGIN}/approvals${query}`, {
    headers: {
      "Accept-Language": "en",
      ...(cookie === null ? {} : { Cookie: `__Host-session=${cookie}` }),
    },
    redirect: "manual",
  });
}

function decide(
  cookie: string,
  approvalId: string,
  decision: "approve" | "reject",
  origin: string | null = ORIGIN,
): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
    Cookie: `__Host-session=${cookie}`,
  };
  if (origin !== null) headers.Origin = origin;
  return exports.default.fetch(`${ORIGIN}/approvals`, {
    method: "POST",
    headers,
    body: new URLSearchParams({ approval_id: approvalId, decision }).toString(),
    redirect: "manual",
  });
}

describe("/approvals", () => {
  it("sends a visitor who is not logged in to the login page first", async () => {
    const response = await getPage(null);
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/login?return=%2Fapprovals");
  });

  it("lists a waiting code request without the code, and warns when the sender is not verified", async () => {
    const cookie = await addSession();
    await pendingCodeRequest({ verified: false });
    const response = await getPage(cookie);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Security-Policy")).toContain(
      "frame-ancestors 'none'",
    );
    expect(html).toContain("Helper Bot");
    expect(html).toContain("shop.example.com");
    expect(html).toContain("The sender could not be verified.");
    // SEC07: the code is never on the page.
    expect(html).not.toContain(CODE_VALUE);
  });

  it("approves, then shows I02 on the list (PRG)", async () => {
    const cookie = await addSession();
    const approvalId = await pendingCodeRequest();
    const posted = await decide(cookie, approvalId, "approve");
    expect(posted.status).toBe(303);
    const location = posted.headers.get("Location") ?? "";
    expect(location).toBe(`/approvals?message=I02&about=${approvalId}`);
    const page = await (
      await getPage(cookie, location.slice("/approvals".length))
    ).text();
    expect(page).toContain("Approved");
    expect(await withAppDb((db) => findApproval(db, approvalId)?.status)).toBe(
      "approved",
    );
  });

  it("rejects, and shows I03", async () => {
    const cookie = await addSession();
    const approvalId = await pendingCodeRequest();
    const posted = await decide(cookie, approvalId, "reject");
    expect(posted.headers.get("Location")).toBe(
      `/approvals?message=I03&about=${approvalId}`,
    );
    expect(await withAppDb((db) => findApproval(db, approvalId)?.status)).toBe(
      "rejected",
    );
  });

  it("shows I04 with the agent's name for a request that expired", async () => {
    const cookie = await addSession();
    const approvalId = await pendingCodeRequest({
      createdAt: systemClock.now() - APPROVAL_TTL_MS,
    });
    const posted = await decide(cookie, approvalId, "approve");
    const location = posted.headers.get("Location") ?? "";
    expect(location).toBe(`/approvals?message=I04&about=${approvalId}`);
    const page = await (
      await getPage(cookie, location.slice("/approvals".length))
    ).text();
    expect(page).toContain(
      "This request has expired. Ask Helper Bot to ask again.",
    );
  });

  it("answers 400 to a post that is not a form", async () => {
    const cookie = await addSession();
    const response = await exports.default.fetch(`${ORIGIN}/approvals`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `__Host-session=${cookie}`,
        Origin: ORIGIN,
      },
      body: "{}",
    });
    expect(response.status).toBe(400);
  });

  it("answers 429 with Retry-After once the login made too many calls", async () => {
    const cookie = await addSession();
    let last: Response | null = null;
    // The screen allows 120 calls a minute per login.
    for (let i = 0; i <= 120; i++) {
      last = await getPage(cookie);
      if (last.status === 429) break;
      await last.body?.cancel();
    }
    expect(last?.status).toBe(429);
    expect(Number(last?.headers.get("Retry-After"))).toBeGreaterThan(0);
  });

  it("refuses a form that is not a decision", async () => {
    const cookie = await addSession();
    const response = await exports.default.fetch(`${ORIGIN}/approvals`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: `__Host-session=${cookie}`,
        Origin: ORIGIN,
      },
      body: "approval_id=req_x&decision=maybe",
    });
    expect(response.status).toBe(400);
  });
});

describe("SEC10 cross-site decisions", () => {
  it("SEC10 refuses a decision posted from another site, or without a login", async () => {
    const cookie = await addSession();
    const approvalId = await pendingCodeRequest();
    for (const origin of ["https://evil.example", "null", null]) {
      const response = await decide(cookie, approvalId, "approve", origin);
      expect(response.status).toBe(403);
    }
    const noLogin = await exports.default.fetch(`${ORIGIN}/approvals`, {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        approval_id: approvalId,
        decision: "approve",
      }).toString(),
    });
    expect(noLogin.status).toBe(403);
    expect(await withAppDb((db) => findApproval(db, approvalId)?.status)).toBe(
      "pending",
    );
  });

  it("SEC10 refuses approve and reject on the screen API from another site", async () => {
    const cookie = await addSession();
    const approvalId = await pendingCodeRequest();
    for (const operation of ["approve", "reject"]) {
      const response = await exports.default.fetch(
        `${ORIGIN}/api/ops/${operation}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: `__Host-session=${cookie}`,
            Origin: "https://evil.example",
          },
          body: JSON.stringify({ approval_id: approvalId }),
        },
      );
      expect(response.status).toBe(403);
    }
    expect(await withAppDb((db) => findApproval(db, approvalId)?.status)).toBe(
      "pending",
    );
  });
});
