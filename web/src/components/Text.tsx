// Shared typography primitive enforcing the text scale from 11_ui_design.md.
// See docs/04_design/01_external/11_ui_design.md「2-3. 文字とアイコン」
import type { ReactNode } from "react";
import { cx } from "./cx";
import styles from "./Text.module.css";

export type TextVariant =
  "pageTitle" | "sectionTitle" | "body" | "secondary" | "caption";

export type TextElement = "h1" | "h2" | "h3" | "p" | "span" | "div";

export type TextProps = {
  variant?: TextVariant;
  as?: TextElement;
  tone?: "primary" | "secondary" | "muted" | "danger";
  mono?: boolean;
  className?: string;
  children: ReactNode;
};

const DEFAULT_TAG: Record<TextVariant, TextElement> = {
  pageTitle: "h1",
  sectionTitle: "h2",
  body: "p",
  secondary: "p",
  caption: "span",
};

export function Text({
  variant = "body",
  as,
  tone = "primary",
  mono = false,
  className,
  children,
}: TextProps) {
  const Tag = as ?? DEFAULT_TAG[variant];
  return (
    <Tag
      className={cx(
        styles.base,
        styles[variant],
        styles[`tone_${tone}`],
        mono && styles.mono,
        className,
      )}
    >
      {children}
    </Tag>
  );
}
