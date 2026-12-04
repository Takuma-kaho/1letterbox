import { describe, expect, it, vi } from "vitest";
import { createHttpScreenApiClient, makeRequestKey } from "./api";
import { codeLabel, msg, t } from "./i18n";

describe("web i18n and API client", () => {
  it("formats screen text, message parameters, and code labels in ja and en", () => {
    expect(t("ja", "home.quarantineLink", { count: 2 })).toBe(
      "隔離メールが2件あります",
    );
    expect(msg("en", "C03", { agent: "Muse" })).toContain("Muse");
    expect(msg("ja", "C03", undefined, "confirm")).toBe("取り消す");
    expect(codeLabel("ja", "agent_status", "suspended")).toBe("停止中");
    expect(codeLabel("en", "mail_kind", "auth")).toBe("Auth");
  });

  it("creates valid disposable request keys", () => {
    const key = makeRequestKey();
    expect(key.length).toBeGreaterThanOrEqual(8);
    expect(key.startsWith("ui_")).toBe(true);
  });

  it("validates HTTP responses against screenResultSchema and handles 401", async () => {
    const onUnauthorized = vi.fn();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: "ok",
            data: { approvals: [], about_agent: null },
            message_id: "A23",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(new Response(null, { status: 401 }));

    const client = createHttpScreenApiClient(onUnauthorized);
    const ok = await client.call("list_approvals", {});
    expect(ok.kind).toBe("result");
    if (ok.kind === "result") {
      expect(ok.result.status).toBe("ok");
      expect(ok.result.data?.approvals).toEqual([]);
    }

    const unauth = await client.call("list_approvals", {});
    expect(unauth.kind).toBe("unauthorized");
    expect(onUnauthorized).toHaveBeenCalledTimes(1);

    fetchSpy.mockRestore();
  });
});
