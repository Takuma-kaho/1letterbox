type DeploymentBindings = import("./shared/tenant").Deployment;

// Bindings that `wrangler types` does not see, declared on both names the
// generated types use:
// - Secrets are not in wrangler.jsonc. See .dev.vars.example.
// - OAUTH_PROVIDER is added by the OAuth library for the handlers it calls.
type OAuthHelpers = import("@cloudflare/workers-oauth-provider").OAuthHelpers;

interface Env extends DeploymentBindings {
  GITHUB_CLIENT_SECRET: string;
  GOOGLE_CLIENT_SECRET: string;
  ENCRYPTION_KEY: string;
  /** Browser notices (Web Push). Without them, only Discord and Telegram work. */
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  OAUTH_PROVIDER: OAuthHelpers;
  EMAIL?: SendEmail;
}

declare namespace Cloudflare {
  interface Env extends DeploymentBindings {
    GITHUB_CLIENT_SECRET: string;
    GOOGLE_CLIENT_SECRET: string;
    ENCRYPTION_KEY: string;
    VAPID_PUBLIC_KEY?: string;
    VAPID_PRIVATE_KEY?: string;
    OAUTH_PROVIDER: OAuthHelpers;
    EMAIL?: SendEmail;
  }
}
