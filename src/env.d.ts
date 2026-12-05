// Bindings that `wrangler types` does not see, declared on both names the
// generated types use:
// - Secrets are not in wrangler.jsonc. See .dev.vars.example.
// - OAUTH_PROVIDER is added by the OAuth library for the handlers it calls.
type OAuthHelpers = import("@cloudflare/workers-oauth-provider").OAuthHelpers;

interface Env {
  GITHUB_CLIENT_SECRET: string;
  GOOGLE_CLIENT_SECRET: string;
  ENCRYPTION_KEY: string;
  OAUTH_PROVIDER: OAuthHelpers;
  EMAIL?: SendEmail;
}

declare namespace Cloudflare {
  interface Env {
    GITHUB_CLIENT_SECRET: string;
    GOOGLE_CLIENT_SECRET: string;
    ENCRYPTION_KEY: string;
    OAUTH_PROVIDER: OAuthHelpers;
    EMAIL?: SendEmail;
  }
}
