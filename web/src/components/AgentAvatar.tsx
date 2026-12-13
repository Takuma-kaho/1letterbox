// Circular avatar for an agent:
// 1. Custom uploaded image (same-origin /api/avatars/{id})
// 2. Custom emoji + 18-color palette token
// 3. Explicitly chosen built-in provider icon
// 4. Auto-matched built-in provider icon from the agent's name
// 5. Deterministic pastel monogram fallback for unrecognized agents
// See docs/04_design/01_external/11_ui_design.md「6. 主要画面のUI表現ルール」
import type { ScreenAgentAvatar } from "../../../src/shared/screen-api";
import {
  ProviderVector,
  matchAgentProvider,
  providerTintOf,
} from "./brand-icons";
import { cx } from "./cx";
import styles from "./AgentAvatar.module.css";

export type AgentAvatarProps = {
  name: string;
  /** Stable seed for monogram fallback color (defaults to name when omitted). */
  seed?: string;
  avatar?: ScreenAgentAvatar | null;
  /** `nav` is the user's own icon in the top bar, between xs and sm. */
  size?: "xs" | "nav" | "sm" | "md" | "lg";
  className?: string;
};

const MONO_PALETTE_COUNT = 10;

function monogramIndex(seed: string): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return hash % MONO_PALETTE_COUNT;
}

function initialsOf(name: string): string {
  const trimmed = name.trim();
  if (trimmed === "") return "?";
  const parts = trimmed.split(/[\s\-_/.]+/).filter((part) => part.length > 0);
  if (parts.length >= 2) {
    const first = Array.from(parts[0] ?? "")[0] ?? "";
    const second = Array.from(parts[1] ?? "")[0] ?? "";
    return `${first}${second}`.toUpperCase();
  }
  // Split camelCase / PascalCase ASCII words such as "MyBot" -> "MB".
  const camelMatch = /^([A-Za-z])[a-z0-9]+([A-Z])/.exec(trimmed);
  if (camelMatch !== null) {
    return `${camelMatch[1] ?? ""}${camelMatch[2] ?? ""}`.toUpperCase();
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
  seed,
  avatar = null,
  size = "lg",
  className,
}: AgentAvatarProps) {
  if (avatar?.kind === "image") {
    return (
      <div
        aria-hidden="true"
        className={cx(styles.avatar, styles[`size_${size}`], className)}
      >
        <img src={avatar.url} alt="" className={styles.image} />
      </div>
    );
  }

  if (avatar?.kind === "emoji") {
    return (
      <div
        aria-hidden="true"
        className={cx(
          styles.avatar,
          styles[`size_${size}`],
          styles.emoji,
          styles[`bg_${avatar.color}`],
          className,
        )}
      >
        <span>{avatar.emoji}</span>
      </div>
    );
  }

  const provider =
    avatar?.kind === "provider" ? avatar.provider : matchAgentProvider(name);

  if (provider !== null) {
    const tint = providerTintOf(provider);
    return (
      <div
        aria-hidden="true"
        className={cx(
          styles.avatar,
          styles[`size_${size}`],
          styles[`tint_${tint}`],
          className,
        )}
      >
        <span className={styles.providerIconBox}>
          <ProviderVector provider={provider} className={styles.providerSvg} />
        </span>
      </div>
    );
  }

  const monoIdx = monogramIndex(seed ?? name);
  return (
    <div
      aria-hidden="true"
      className={cx(
        styles.avatar,
        styles[`size_${size}`],
        styles[`mono_${monoIdx}`],
        className,
      )}
    >
      <span>{initialsOf(name)}</span>
    </div>
  );
}
