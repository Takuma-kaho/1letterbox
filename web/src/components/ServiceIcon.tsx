// Rounded-square color service/integration badge with bundled SVG brand icons
// and a clean 1-letter monogram fallback for unrecognized services/domains.
// Also supports bare inline icon rendering inside buttons.
import { Bell, Mail } from "lucide-react";
import {
  ServiceVector,
  matchServiceBrand,
  serviceTintOf,
  type ServiceBrandId,
} from "./brand-icons";
import { cx } from "./cx";
import styles from "./ServiceIcon.module.css";

export type ServiceIconProps = {
  /** Explicit brand override (e.g. "gmail", "discord", "telegram", "browser"). */
  brand?: ServiceBrandId | "browser";
  /** Service display name (or sender/domain) used for auto-matching and fallback monogram. */
  name?: string | null;
  /** Associated domains used for auto-matching and fallback monogram. */
  domains?: readonly string[];
  size?: "xs" | "sm" | "md" | "lg";
  /** When true, renders just the bare vector icon without a background container. */
  bare?: boolean;
  className?: string | undefined;
};

const GENERIC_SUBDOMAINS = new Set([
  "mail",
  "email",
  "noreply",
  "no-reply",
  "notify",
  "notifications",
  "notification",
  "accounts",
  "account",
  "auth",
  "login",
  "news",
  "mg",
  "em",
  "send",
  "smtp",
  "www",
  "m",
]);

function monogramCharOf(
  name?: string | null,
  domains?: readonly string[],
): string | null {
  const trimmed = (name ?? "").trim();
  if (trimmed !== "") {
    if (trimmed.includes("@")) {
      const host = trimmed.slice(trimmed.lastIndexOf("@") + 1);
      return monogramFromDomain(host);
    }
    if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(trimmed)) {
      return monogramFromDomain(trimmed);
    }
    const chars = Array.from(trimmed);
    const alnum = chars.find((ch) => /[\p{L}\p{N}]/u.test(ch));
    return (alnum ?? chars[0] ?? "").toUpperCase() || null;
  }
  const firstDomain = domains?.find((d) => d.trim() !== "");
  if (firstDomain !== undefined) {
    return monogramFromDomain(firstDomain);
  }
  return null;
}

function monogramFromDomain(rawDomain: string): string | null {
  const parts = rawDomain
    .trim()
    .toLowerCase()
    .replace(/^@/, "")
    .split(".")
    .filter((p) => p.length > 0);
  if (parts.length === 0) return null;
  const meaningful =
    parts.find(
      (p, idx) => idx < parts.length - 1 && !GENERIC_SUBDOMAINS.has(p),
    ) ?? parts[0];
  const ch = meaningful ? Array.from(meaningful)[0] : undefined;
  return ch !== undefined ? ch.toUpperCase() : null;
}

export function ServiceIcon({
  brand,
  name,
  domains,
  size = "md",
  bare = false,
  className,
}: ServiceIconProps) {
  if (brand === "browser") {
    const iconPx =
      size === "lg" ? 16 : size === "md" ? 15 : size === "sm" ? 13 : 11;
    if (bare) {
      return (
        <Bell
          size={iconPx}
          strokeWidth={1.85}
          aria-hidden="true"
          className={cx(styles.bareIcon, className)}
        />
      );
    }
    return (
      <span
        aria-hidden="true"
        className={cx(
          styles.badge,
          styles[`size_${size}`],
          styles.tint_neutral,
          className,
        )}
      >
        <Bell size={iconPx} strokeWidth={1.85} className={styles.bellGlyph} />
      </span>
    );
  }

  const matched = brand ?? matchServiceBrand(name, domains);

  if (bare) {
    if (matched !== null) {
      return (
        <span
          aria-hidden="true"
          className={cx(styles.bareWrap, styles[`bare_${size}`], className)}
        >
          <ServiceVector brand={matched} className={styles.vector} />
        </span>
      );
    }
    const iconPx =
      size === "lg" ? 16 : size === "md" ? 15 : size === "sm" ? 13 : 11;
    return (
      <Mail
        size={iconPx}
        strokeWidth={1.8}
        aria-hidden="true"
        className={cx(styles.bareIcon, className)}
      />
    );
  }

  if (matched !== null) {
    const tint = serviceTintOf(matched);
    return (
      <span
        aria-hidden="true"
        className={cx(
          styles.badge,
          styles[`size_${size}`],
          styles[`tint_${tint}`],
          className,
        )}
      >
        <span className={styles.iconBox}>
          <ServiceVector brand={matched} className={styles.vector} />
        </span>
      </span>
    );
  }

  const mono = monogramCharOf(name, domains);
  return (
    <span
      aria-hidden="true"
      className={cx(
        styles.badge,
        styles[`size_${size}`],
        styles.monogram,
        className,
      )}
    >
      {mono !== null ? (
        <span>{mono}</span>
      ) : (
        <Mail
          size={size === "lg" ? 15 : size === "md" ? 14 : 11}
          strokeWidth={1.8}
          className={styles.bellGlyph}
        />
      )}
    </span>
  );
}
