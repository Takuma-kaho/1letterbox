// The MCP entry at /mcp. Each request is handled on its own, with nothing kept
// per connection. Tool calls go through the common request flow, which checks
// the input itself, so errors follow the design (invalid_input and A08)
// instead of the MCP library's own messages.
// See docs/04_design/02_internal/02_external_interface.md「3. MCP（Museとのやり取り）」
import { Server, createMcpHandler } from "@modelcontextprotocol/server";
import { z } from "zod";
import { ERROR_STATUSES, type OpStatus } from "../../shared/codes";
import { isAgentMessageId, messageText } from "../../shared/messages";
import type { OpResult } from "../../shared/types";
import {
  runOperation,
  verifyAgentCredential,
  type McpCredential,
  type OperationRegistry,
} from "../../ops/run-operation";
import { INSTRUCTIONS } from "./instructions";
import { listTools } from "./tools";

const SERVER_INFO = { name: "1letterbox", version: "0.0.0" };

/** Serve one MCP request. The caller has already found the credential. Returns 401 if it is not valid. */
export async function handleMcp(
  request: Request,
  env: Env,
  credential: McpCredential | null,
  operations: OperationRegistry,
): Promise<Response> {
  if (credential === null || !(await verifyAgentCredential(env, credential))) {
    return new Response(null, {
      status: 401,
      headers: { "WWW-Authenticate": "Bearer" },
    });
  }
  const handler = createMcpHandler(
    () => createServer(env, credential, operations),
    { legacy: "stateless" },
  );
  return handler.fetch(request);
}

/**
 * The credential the OAuth library passed for this request: an OAuth
 * connection, or a key it could not read as its own token. Null if the
 * value is not one of these.
 */
export function credentialOf(props: unknown): McpCredential | null {
  const parsed = CredentialProps.safeParse(props);
  return parsed.success ? parsed.data : null;
}

const CredentialProps = z.discriminatedUnion("method", [
  z.object({ method: z.literal("key"), key: z.string().min(1) }),
  z.object({ method: z.literal("oauth"), client_id: z.string().min(1) }),
]);

function createServer(
  env: Env,
  credential: McpCredential,
  operations: OperationRegistry,
): Server {
  const server = new Server(SERVER_INFO, {
    capabilities: { tools: {} },
    instructions: INSTRUCTIONS,
  });
  server.setRequestHandler("tools/list", () => ({
    tools: listTools(operations),
  }));
  server.setRequestHandler("tools/call", async (request) => {
    const outcome = await runOperation(env, {
      channel: "mcp",
      credential,
      operation: request.params.name,
      input: request.params.arguments,
    });
    // Anything but a result is answered as a protocol error, with nothing
    // about the inside of the app.
    if (outcome.kind !== "result")
      throw new Error("The call could not be completed.");
    return toolResult(outcome.result);
  });
  return server;
}

/** A tool result with the same content as structured content and as text. */
export function toolResult(result: OpResult<unknown>) {
  // Screen messages belong to operations agents cannot call.
  if (!isAgentMessageId(result.message_id))
    throw new Error("A screen message was returned to an agent.");
  // The data comes first, so it can never replace the status or next_step.
  const body = {
    ...(isRecord(result.data) ? result.data : {}),
    status: result.status,
    ...(result.request_id === undefined
      ? {}
      : { request_id: result.request_id }),
    ...(result.retry_after === undefined
      ? {}
      : { retry_after: result.retry_after }),
    next_step: messageText(result.message_id, result.message_params),
  };
  return {
    content: [{ type: "text" as const, text: JSON.stringify(body) }],
    structuredContent: body,
    ...(isError(result.status) ? { isError: true } : {}),
  };
}

function isError(status: OpStatus): boolean {
  return ERROR_STATUSES.some((error) => error === status);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
