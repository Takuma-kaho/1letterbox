// Workers AI: a small text model, called from the Worker. Mail content is
// passed as data in the user message, never mixed into the instructions.
// See docs/04_design/02_internal/02_external_interface.md「11. Workers AI」
import { AI_TIMEOUT_MS, SAFETY_MODEL } from "../shared/config";
import { errorNameOf, logEvent } from "../shared/logger";

export type ModelMessage = { role: "system" | "user"; content: string };

/** The part of the AI binding used here, so tests can pass a fake. */
export type ModelRunner = {
  run(
    model: typeof SAFETY_MODEL,
    input: {
      messages: ModelMessage[];
      max_tokens: number;
      temperature: number;
    },
  ): Promise<unknown>;
};

const TIMED_OUT = Symbol("timed out");

/**
 * The model's answer text, or null if the call failed or timed out. A
 * failure is logged with its reason, since callers treat it as a risk and
 * would otherwise hide a broken model.
 */
export async function askModel(
  ai: ModelRunner,
  messages: ModelMessage[],
): Promise<string | null> {
  try {
    const call = ai.run(SAFETY_MODEL, {
      messages,
      max_tokens: 40,
      temperature: 0,
    });
    const timeout = new Promise<typeof TIMED_OUT>((resolve) =>
      setTimeout(() => {
        resolve(TIMED_OUT);
      }, AI_TIMEOUT_MS),
    );
    const answer: unknown = await Promise.race([call, timeout]);
    if (answer === TIMED_OUT) {
      logEvent("model_failed", { model_failure: "timeout" });
      return null;
    }
    if (
      typeof answer === "object" &&
      answer !== null &&
      "response" in answer &&
      typeof answer.response === "string"
    )
      return answer.response;
    logEvent("model_failed", { model_failure: "unexpected_answer" });
    return null;
  } catch (error) {
    logEvent("model_failed", {
      model_failure: "error",
      error_name: errorNameOf(error),
    });
    return null;
  }
}
