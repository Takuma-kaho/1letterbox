import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AgentAvatar } from "./AgentAvatar";
import { ServiceIcon } from "./ServiceIcon";
import { PROVIDER_CATALOG, matchAgentProvider } from "./brand-icons";

afterEach(cleanup);

describe("brand-icons matching and fallback", () => {
  it("matches all supported AI agent providers including specific aliases first", () => {
    expect(PROVIDER_CATALOG).toHaveLength(23);
    expect(matchAgentProvider("Muse")).toBe("muse");
    expect(matchAgentProvider("GrokBot")).toBe("grokbot");
    expect(matchAgentProvider("Grok 3")).toBe("grok");
    expect(matchAgentProvider("OpenAI Codex")).toBe("openai");
    expect(matchAgentProvider("ChatGPT")).toBe("openai");
    expect(matchAgentProvider("Dots")).toBe("openai");
    expect(matchAgentProvider("Hermes Agent")).toBe("hermes");
    expect(matchAgentProvider("Cursor")).toBe("cursor");
    expect(matchAgentProvider("Claude Code")).toBe("claudecode");
    expect(matchAgentProvider("Claude")).toBe("claude");
    expect(matchAgentProvider("Antigravity")).toBe("antigravity");
    expect(matchAgentProvider("Gemini Pro")).toBe("gemini");
    expect(matchAgentProvider("Windsurf")).toBe("windsurf");
    expect(matchAgentProvider("GitHub Copilot")).toBe("copilot");
    expect(matchAgentProvider("DeepSeek R1")).toBe("deepseek");
    expect(matchAgentProvider("Perplexity")).toBe("perplexity");
    expect(matchAgentProvider("Mistral")).toBe("mistral");
    expect(matchAgentProvider("Cline")).toBe("cline");
    expect(matchAgentProvider("Roo Code")).toBe("roocode");
    expect(matchAgentProvider("Manus")).toBe("manus");
    expect(matchAgentProvider("OpenClaw")).toBe("openclaw");
    expect(matchAgentProvider("Devin")).toBe("devin");
    expect(matchAgentProvider("Kiro")).toBe("kiro");
    expect(matchAgentProvider("Qwen")).toBe("qwen");
    expect(matchAgentProvider("Ollama")).toBe("ollama");

    // Unrecognized agents fall back to monogram instead of false positives.
    expect(matchAgentProvider("My Custom Bot")).toBeNull();
    expect(matchAgentProvider("自社エージェント")).toBeNull();
  });

  it("renders bundled SVG for matched/selected providers and deterministic monogram for unknown agents", () => {
    const matched = render(<AgentAvatar name="Cursor" size="lg" />);
    expect(matched.container.querySelector("svg")).not.toBeNull();
    cleanup();

    const explicit = render(
      <AgentAvatar
        name="Unrelated Name"
        avatar={{ kind: "provider", provider: "hermes" }}
        size="md"
      />,
    );
    expect(explicit.container.querySelector("svg")).not.toBeNull();
    cleanup();

    const camel = render(<AgentAvatar name="MyBot" seed="agt_1" size="lg" />);
    expect(camel.container.querySelector("svg")).toBeNull();
    expect(camel.container.textContent).toBe("MB");
    cleanup();

    const jp = render(
      <AgentAvatar name="営業エージェント" seed="agt_2" size="md" />,
    );
    expect(jp.container.textContent).toBe("営");
  });

  it.each([
    ["notifications@github.com", "G"],
    ["user@gmail.com", "G"],
    ["noreply@mail.figma.com", "F"],
    ["alerts@outlook.com", "O"],
    ["Stripe", "S"],
    ["Pineapple", "P"],
    ["mail.acme.co", "A"],
  ])("uses a monogram for %s without inferring a brand", (name, initial) => {
    const { container } = render(<ServiceIcon name={name} />);
    expect(container.textContent).toBe(initial);
    expect(container.querySelector("svg")).toBeNull();
  });

  it("uses a service name or domain for the monogram even for known domains", () => {
    const { container, rerender } = render(
      <ServiceIcon name="Custom Name" domains={["discord.com"]} />,
    );
    expect(container.textContent).toBe("C");
    rerender(<ServiceIcon domains={["mail.telegram.org"]} />);
    expect(container.textContent).toBe("T");
  });

  it.each(["gmail", "discord", "telegram"] as const)(
    "keeps the explicit %s integration icon in badges and buttons",
    (brand) => {
      const { container, rerender } = render(<ServiceIcon brand={brand} />);
      expect(container.querySelector("svg path")).not.toBeNull();
      rerender(<ServiceIcon brand={brand} bare />);
      expect(container.querySelector("svg path")).not.toBeNull();
    },
  );
});
