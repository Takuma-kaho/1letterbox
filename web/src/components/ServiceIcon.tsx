// Use monograms for mail and service names. Only explicit integrations get logos.
import { Bell, Mail } from "lucide-react";
import { ServiceVector, type ServiceBrandId } from "./brand-icons";
import { cx } from "./cx";
import styles from "./ServiceIcon.module.css";

export type ServiceIconProps = {
  /** Set only for a known integration or a browser notification. */
  brand?: ServiceBrandId | "browser";
  /** Service name, email address or domain for the monogram. */
  name?: string | null;
  /** Fallback domains when the name is empty. */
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

  if (bare) {
    if (brand !== undefined) {
      return (
        <span
          aria-hidden="true"
          className={cx(styles.bareWrap, styles[`bare_${size}`], className)}
        >
          <ServiceVector brand={brand} className={styles.vector} />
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

  if (brand !== undefined) {
    return (
      <span
        aria-hidden="true"
        className={cx(
          styles.badge,
          styles[`size_${size}`],
          styles[`brand_${brand}`],
          className,
        )}
      >
        <span className={styles.iconBox}>
          <ServiceVector brand={brand} className={styles.vector} />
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
