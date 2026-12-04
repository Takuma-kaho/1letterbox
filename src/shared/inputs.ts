// Input schemas shared across MCP tools, screen API contracts, and ops.
// See docs/04_design/02_internal/02_external_interface.md「3-2. ツールの共通の決まり」
import { z } from "zod";

/** The key an agent sets on each write call, so a repeated call runs once. */
export const RequestKey = z.string().min(8).max(100);
