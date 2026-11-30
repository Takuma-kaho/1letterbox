// Workers AI: a small text model, called from the Worker. Mail content is
// passed as data in the user message, never mixed into the instructions.
// See docs/04_design/02_internal/02_external_interface.md「11. Workers AI」
import { AI_TIMEOUT_MS, SAFETY_MODEL } from "../shared/config";

export type ModelMessage = { role: "system" | "user"; content: string };

/** The model's answer text, or null if the call failed or timed out. */
export async function askModel(
  ai: Ai,
  messages: ModelMessage[],
): Promise<string | null> {
  try {
    const call = ai.run(SAFETY_MODEL, {
      messages,
      max_tokens: 40,
      temperature: 0,
    });
    const timeout = new Promise<null>((resolve) =>
      setTimeout(() => {
        resolve(null);
      }, AI_TIMEOUT_MS),
    );
    const answer: unknown = await Promise.race([call, timeout]);
    if (
      typeof answer === "object" &&
      answer !== null &&
      "response" in answer &&
      typeof answer.response === "string"
    )
      return answer.response;
    return null;
  } catch {
    return null;
  }
}
