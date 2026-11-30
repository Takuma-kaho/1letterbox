// Call the real Worker from outside, as Muse and the screen do.
import { env, exports } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { z } from "zod";
import { sha256Hex } from "../../src/shared/crypto";
import { SessionId, newId, randomPart } from "../../src/shared/ids";
import { insertAgent, type AgentRow } from "../../src/store/agents";
import { insertCredential } from "../../src/store/agent-credentials";
import { openDb, type Db } from "../../src/store/db";
import { insertSession } from "../../src/store/sessions";
import { agentRow, keyCredentialRow } from "./rows";

export const ORIGIN = "https://app.example";

/** Run a function with the database of the store the Worker uses. */
export function withAppDb<T>(fn: (db: Db) => T): Promise<T> {
  return runInDurableObject(
    env.DATA_STORE.getByName("main"),
    (_instance, state) => fn(openDb(state.storage)),
  );
}

/** Add an agent with a new key to the app's store. Returns the key. */
export async function addAgent(
  overrides: Partial<AgentRow> = {},
): Promise<{ agent: AgentRow; key: string }> {
  const agent = agentRow(overrides);
  const key = `key-${randomPart(24)}`;
  const keyHash = await sha256Hex(key);
  await withAppDb((db) => {
    insertAgent(db, agent);
    insertCredential(db, keyCredentialRow(agent.id, keyHash));
  });
  return { agent, key };
}

/** Add a screen login to the app's store. Returns the cookie value. */
export async function addSession(): Promise<string> {
  const token = randomPart(32);
  const tokenHash = await sha256Hex(token);
  await withAppDb((db) =>
    insertSession(db, {
      id: newId(SessionId),
      token_hash: tokenHash,
      device_name: "Test",
      last_used_at: 0,
      expires_at: Number.MAX_SAFE_INTEGER,
    }),
  );
  return token;
}

let nextId = 1;

/** Send one JSON-RPC request to /mcp and return the HTTP response. */
export function mcpRequest(
  method: string,
  params: unknown,
  key: string | null,
): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": "2025-06-18",
  };
  if (key !== null) headers.Authorization = `Bearer ${key}`;
  return exports.default.fetch(`${ORIGIN}/mcp`, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params }),
  });
}

/** The JSON-RPC message in a response, whether it came as JSON or as an event stream. */
export async function rpcBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (
    (response.headers.get("Content-Type") ?? "").includes("text/event-stream")
  ) {
    const data = text
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .at(-1);
    return data === undefined ? null : JSON.parse(data);
  }
  return JSON.parse(text);
}

/** Call a tool and return the JSON-RPC message. */
export async function callTool(
  key: string,
  name: string,
  args: unknown = {},
): Promise<unknown> {
  return rpcBody(
    await mcpRequest("tools/call", { name, arguments: args }, key),
  );
}

const ToolsList = z.object({
  result: z.object({ tools: z.array(z.object({ name: z.string() })) }),
});
const ToolCall = z.object({
  result: z.object({
    content: z.array(z.object({ text: z.string() })),
    structuredContent: z.unknown(),
  }),
});

/** The tool names in a tools/list answer. */
export function toolNamesOf(body: unknown): string[] {
  return ToolsList.parse(body).result.tools.map((tool) => tool.name);
}

/** The text and the structured content of a tools/call answer. */
export function toolContentOf(body: unknown): {
  text: string;
  structured: unknown;
} {
  const { result } = ToolCall.parse(body);
  return {
    text: result.content[0]?.text ?? "",
    structured: result.structuredContent,
  };
}
