import { describe, expect, it } from "vitest";
import { oauthAppOf } from "./oauth-app";

describe("oauthAppOf", () => {
  it("keys a client ID that is a URL by its domain, whatever it redirects to", () => {
    expect(
      oauthAppOf("https://Muse.example/oauth/client.json", {
        clientName: "Muse",
        redirectUris: ["http://127.0.0.1:3000/callback"],
      }),
    ).toEqual({ app_name: "Muse", app_key: "host:muse.example" });
  });

  it("keys a registered client by the one host it redirects to", () => {
    expect(
      oauthAppOf("abc", {
        clientName: " Muse ",
        redirectUris: [
          "https://app.muse.example/a",
          "https://APP.muse.example/b",
          "http://localhost:8080/c",
        ],
      }),
    ).toEqual({ app_name: "Muse", app_key: "host:app.muse.example" });
  });

  it("keys a native app's private-use redirect by its scheme, so two apps with the same host differ", () => {
    const keyOf = (redirectUri: string) =>
      oauthAppOf("abc", { clientName: "App", redirectUris: [redirectUri] })
        .app_key;
    expect(keyOf("com.muse.app:/callback")).toBe("host:com.muse.app:");
    expect(keyOf("com.alpha.reader://oauth/callback")).toBe(
      "host:com.alpha.reader://oauth",
    );
    expect(keyOf("com.beta.writer://oauth/callback")).toBe(
      "host:com.beta.writer://oauth",
    );
  });

  it("falls back to the name for an app on this device or with several hosts", () => {
    for (const redirectUris of [
      ["http://localhost:3000/cb", "http://127.0.0.1/cb", "http://[::1]/cb"],
      ["https://a.example/cb", "https://b.example/cb"],
    ])
      expect(oauthAppOf("abc", { clientName: "Code", redirectUris })).toEqual({
        app_name: "Code",
        app_key: "name:Code",
      });
  });

  it("names a client that gave no name, or is unknown, by its ID", () => {
    expect(oauthAppOf("abc", { redirectUris: [] })).toEqual({
      app_name: "abc",
      app_key: "name:abc",
    });
    expect(oauthAppOf("abc", null)).toEqual({
      app_name: "abc",
      app_key: "name:abc",
    });
  });
});
