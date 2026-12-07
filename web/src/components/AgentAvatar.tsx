// Circular avatar for an agent, picking a crisp provider glyph or initials
// from its name until custom avatars are introduced.
// See docs/04_design/01_external/11_ui_design.md「6. 主要画面のUI表現ルール」
import { Sparkles, Terminal, Zap } from "lucide-react";
import { cx } from "./cx";
import styles from "./AgentAvatar.module.css";

export type AgentAvatarProps = {
  name: string;
  size?: "md" | "lg";
  className?: string;
};

function initialsOf(name: string): string {
  const trimmed = name.trim();
  if (trimmed === "") return "?";
  const parts = trimmed.split(/[\s\-_]+/).filter((part) => part.length > 0);
  if (parts.length >= 2) {
    const first = Array.from(parts[0] ?? "")[0] ?? "";
    const second = Array.from(parts[1] ?? "")[0] ?? "";
    return `${first}${second}`.toUpperCase();
  }
  const chars = Array.from(trimmed);
  const firstChar = chars[0] ?? "?";
  const secondChar = chars[1];
  if (
    secondChar !== undefined &&
    /^[A-Za-z0-9]$/.test(firstChar) &&
    /^[A-Za-z0-9]$/.test(secondChar)
  ) {
    return `${firstChar}${secondChar}`.toUpperCase();
  }
  return firstChar.toUpperCase();
}

export function AgentAvatar({
  name,
  size = "lg",
  className,
}: AgentAvatarProps) {
  const lower = name.toLowerCase();
  const iconSize = size === "lg" ? 30 : 18;

  let content;
  if (lower.includes("muse") || lower.includes("gemini")) {
    content = <Sparkles size={iconSize} strokeWidth={1.75} />;
  } else if (
    lower.includes("codex") ||
    lower.includes("openai") ||
    lower.includes("chatgpt")
  ) {
    content = <Terminal size={iconSize} strokeWidth={1.75} />;
  } else if (lower.includes("grok")) {
    content = <Zap size={iconSize} strokeWidth={1.75} />;
  } else if (lower.includes("claude")) {
    content = <span>{lower.includes("code") ? "CC" : "CL"}</span>;
  } else {
    content = <span>{initialsOf(name)}</span>;
  }

  return (
    <div
      aria-hidden="true"
      className={cx(styles.avatar, styles[`size_${size}`], className)}
    >
      {content}
    </div>
  );
}
