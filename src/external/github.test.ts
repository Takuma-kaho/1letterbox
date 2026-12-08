import { describe, expect, it, vi } from "vitest";
import { fetchLatestRelease } from "./github";

describe("fetchLatestRelease (I07)", () => {
  it("returns the normalized stable version and GitHub release URL", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          tag_name: "v1.2.0",
          html_url:
            "https://github.com/Takuma-kaho/1letterbox/releases/tag/v1.2.0",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    const release = await fetchLatestRelease(
      "Takuma-kaho/1letterbox",
      mockFetch,
    );
    expect(release).toEqual({
      version: "1.2.0",
      url: "https://github.com/Takuma-kaho/1letterbox/releases/tag/v1.2.0",
    });
    expect(mockFetch).toHaveBeenCalledOnce();
    const [calledUrl, calledInit] = mockFetch.mock.calls[0] ?? [];
    expect(calledUrl).toBe(
      "https://api.github.com/repos/Takuma-kaho/1letterbox/releases/latest",
    );
    expect(calledInit?.headers).toEqual({
      Accept: "application/vnd.github+json",
      "User-Agent": "1letterbox",
    });
  });

  it("returns null on 404, non-stable tags, or non-GitHub URLs", async () => {
    const notFound = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(null, { status: 404 }));
    expect(
      await fetchLatestRelease("Takuma-kaho/1letterbox", notFound),
    ).toBeNull();

    const badTag = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          tag_name: "v1.2.0-rc.1",
          html_url:
            "https://github.com/Takuma-kaho/1letterbox/releases/tag/v1.2.0-rc.1",
        }),
        { status: 200 },
      ),
    );
    expect(
      await fetchLatestRelease("Takuma-kaho/1letterbox", badTag),
    ).toBeNull();

    const badHost = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          tag_name: "v1.2.0",
          html_url: "https://evil.example/releases/v1.2.0",
        }),
        { status: 200 },
      ),
    );
    expect(
      await fetchLatestRelease("Takuma-kaho/1letterbox", badHost),
    ).toBeNull();
  });

  it("throws when GitHub returns an unexpected HTTP error", async () => {
    const serverError = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("down", { status: 503 }));
    await expect(
      fetchLatestRelease("Takuma-kaho/1letterbox", serverError),
    ).rejects.toThrow("GitHub release request failed.");
  });
});
