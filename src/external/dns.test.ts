import { afterEach, describe, expect, it, vi } from "vitest";
import { joinTxtStrings, lookupTxt } from "./dns";

afterEach(() => {
  vi.restoreAllMocks();
});

function answer(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

describe("lookupTxt", () => {
  it("returns the TXT records, joined, and asks for JSON", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      answer({
        Status: 0,
        Answer: [
          { type: 5, data: "alias.example.com." },
          { type: 16, data: '"v=DKIM1; k=rsa; " "p=AB\\"C"' },
        ],
      }),
    );
    expect(await lookupTxt("a1._domainkey.example.com")).toEqual([
      'v=DKIM1; k=rsa; p=AB"C',
    ]);
    const [url, init] = fetchSpy.mock.calls[0] ?? [];
    expect(url).toBe(
      "https://cloudflare-dns.com/dns-query?name=a1._domainkey.example.com&type=TXT",
    );
    expect(init?.headers).toEqual({ Accept: "application/dns-json" });
  });

  it("remembers an answer, so the same name is not asked again", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(() =>
        Promise.resolve(answer({ Status: 0, Answer: [] })),
      );
    await lookupTxt("a2._domainkey.example.com");
    await lookupTxt("a2._domainkey.example.com");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("returns null when the name does not exist, the answer is wrong, or the call fails", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(answer({ Status: 3 }));
    expect(await lookupTxt("a3._domainkey.example.com")).toBeNull();
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(answer({}, 500));
    expect(await lookupTxt("a4._domainkey.example.com")).toBeNull();
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(answer({ Answer: 1 }));
    expect(await lookupTxt("a5._domainkey.example.com")).toBeNull();
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("down"));
    expect(await lookupTxt("a6._domainkey.example.com")).toBeNull();
  });
});

describe("joinTxtStrings", () => {
  it("keeps text without quotes as it is", () => {
    expect(joinTxtStrings("v=DKIM1")).toBe("v=DKIM1");
  });
});
