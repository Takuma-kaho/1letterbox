// Secrets are not in wrangler.jsonc, so `wrangler types` does not see them.
// They are declared here, on both names the generated types use for the
// bindings. See .dev.vars.example.
interface Env {
  GITHUB_CLIENT_SECRET: string;
}

declare namespace Cloudflare {
  interface Env {
    GITHUB_CLIENT_SECRET: string;
  }
}
