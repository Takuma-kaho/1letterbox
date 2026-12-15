// Separate in-memory bindings for the hosted stack, including a local D1.
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      remoteBindings: false,
      miniflare: {
        d1Databases: ["HOSTED_DB"],
        bindings: {
          EDITION: "hosted",
          ADDRESS_DOMAIN: "agent.example.com",
          ATTACHMENT_DELIVERY: "url",
          HOSTED_ROUTE_KEY: btoa("r".repeat(32)),
          HOSTED_LINK_KEY: btoa("l".repeat(32)),
          HOSTED_WRAP_KEY: btoa("w".repeat(32)),
        },
      },
    }),
  ],
  test: { include: ["test/hosted/**/*.hosted.ts"] },
});
