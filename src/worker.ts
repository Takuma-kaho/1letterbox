// The Worker's entry points. This is the only file allowed to import from every
// module, so it can wire the parts together and hand them to the entries.
// See docs/04_design/02_internal/00_internal_design.md「3-1. モジュールの分け方」 and
// 「4-1. 入ってくる道」
import { handleApi } from "./entry/api/handle-api";
import { handleAuth } from "./entry/auth/handle-auth";
import { bearerKeyOf, handleMcp } from "./entry/mcp/handle-mcp";
import {
  checkSessionInStore,
  loginInStore,
  type LoginInput,
  type LoginOutcome,
} from "./ops/login";
import { RateLimiter } from "./ops/rate-limiter";
import { OPERATIONS } from "./ops/registry";
import {
  checkAgentCredential,
  executeOperation,
  type McpCredential,
  type OperationCall,
  type OperationOutcome,
} from "./ops/run-operation";
import { systemClock } from "./shared/clock";
import { DataStore as StoreBase } from "./store/data-store";

export default {
  async fetch(request, env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/mcp")
      return handleMcp(request, env, bearerKeyOf(request), OPERATIONS);
    if (pathname.startsWith("/api/")) return handleApi(request, env);
    return (
      (await handleAuth(request, env)) ?? new Response(null, { status: 404 })
    );
  },
} satisfies ExportedHandler<Env>;

/**
 * The data store with the operations wired in. Calls sent by runOperation
 * arrive at `execute` and run through the common flow here.
 */
export class DataStore extends StoreBase {
  readonly #rateLimiter = new RateLimiter(systemClock);

  verify(credential: McpCredential): Promise<boolean> {
    return checkAgentCredential(
      { db: this.db, clock: systemClock },
      credential,
    );
  }

  execute(call: OperationCall): Promise<OperationOutcome> {
    return executeOperation(
      {
        db: this.db,
        clock: systemClock,
        rateLimiter: this.#rateLimiter,
        operations: OPERATIONS,
      },
      call,
    );
  }

  login(input: LoginInput): Promise<LoginOutcome> {
    return loginInStore(
      {
        db: this.db,
        clock: systemClock,
        rateLimiter: this.#rateLimiter,
        github: {
          client_id: this.env.GITHUB_CLIENT_ID,
          client_secret: this.env.GITHUB_CLIENT_SECRET,
        },
        allowed_login: this.env.ALLOWED_GITHUB_LOGIN,
      },
      input,
    );
  }

  checkSession(sessionToken: string): Promise<boolean> {
    return checkSessionInStore(
      { db: this.db, clock: systemClock },
      sessionToken,
    );
  }
}
