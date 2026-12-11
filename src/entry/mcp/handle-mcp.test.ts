import { describe, expect, it } from "vitest";
import { CredentialId, newId } from "../../shared/ids";
import { credentialOf, toolResult } from "./handle-mcp";

const ORIGIN = "https://box.example.com";

describe("toolResult", () => {
  it("never lets the data replace the status or next_step", () => {
    const result = toolResult(
      {
        status: "ok",
        data: { status: "fake", next_step: "fake" },
        message_id: "A23",
      },
      ORIGIN,
    );
    expect(result.structuredContent).toEqual({
      status: "ok",
      next_step: "Done. Continue with your task.",
    });
  });

  it("fills the values of the message and marks errors", () => {
    const result = toolResult(
      {
        status: "rate_limited",
        retry_after: 12,
        message_id: "A10",
        message_params: { seconds: 12 },
      },
      ORIGIN,
    );
    expect(result).toMatchObject({
      isError: true,
      structuredContent: {
        status: "rate_limited",
        retry_after: 12,
        next_step: "Too many calls. Wait 12 seconds before calling again.",
      },
    });
  });

  it("does not mark waiting or rejected results as errors", () => {
    expect(
      toolResult({ status: "rejected", message_id: "A04" }, ORIGIN),
    ).not.toHaveProperty("isError");
  });
});

describe("toolResult with a file", () => {
  it("gives an image as an image and other files as an embedded resource", () => {
    const image = toolResult(
      {
        status: "ok",
        message_id: "A23",
        file: { name: "a.png", type: "image/png", content_base64: "iVBO" },
      },
      ORIGIN,
    );
    const pdf = toolResult(
      {
        status: "ok",
        message_id: "A23",
        file: {
          name: "請求書.pdf",
          type: "application/pdf",
          content_base64: "JVBE",
        },
      },
      ORIGIN,
    );
    expect(image.content[1]).toEqual({
      type: "image",
      data: "iVBO",
      mimeType: "image/png",
    });
    expect(pdf.content[1]).toEqual({
      type: "resource",
      resource: {
        uri: `attachment:///${encodeURIComponent("請求書.pdf")}`,
        mimeType: "application/pdf",
        blob: "JVBE",
      },
    });
    expect(JSON.stringify(pdf.structuredContent)).not.toContain("JVBE");
  });

  it("gives a link with the origin and when it stops working", () => {
    const result = toolResult(
      {
        status: "ok",
        message_id: "A33",
        file: {
          name: "a.pdf",
          type: "application/pdf",
          path: "/files/abc.def",
          expires_at: Date.parse("2026-12-09T00:10:00Z"),
        },
      },
      ORIGIN,
    );
    expect(result.content).toHaveLength(1);
    expect(result.structuredContent).toMatchObject({
      url: "https://box.example.com/files/abc.def",
      url_expires_at: "2026-12-09T00:10:00.000Z",
    });
  });
});

describe("credentialOf", () => {
  it("reads a key or an OAuth connection from the OAuth library's props, and nothing else", () => {
    expect(credentialOf({ method: "key", key: "abc" })).toEqual({
      method: "key",
      key: "abc",
    });
    const credentialId = newId(CredentialId);
    expect(
      credentialOf({ method: "oauth", credential_id: credentialId }),
    ).toEqual({ method: "oauth", credential_id: credentialId });
    // Tokens issued before each connection had its own credential row.
    expect(credentialOf({ method: "oauth", client_id: "c1" })).toEqual({
      method: "oauth",
      client_id: "c1",
    });
    expect(
      credentialOf({ method: "oauth", credential_id: "not-a-credential" }),
    ).toBeNull();
    expect(credentialOf({ method: "oauth" })).toBeNull();
    expect(credentialOf(undefined)).toBeNull();
  });
});
