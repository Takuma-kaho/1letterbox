// Brand vector renderer and matching catalog for AI agent providers and
// common web services/integrations. All SVG geometry is bundled locally in
// brand-icon-data.ts (zero external requests, strict CSP style-src 'self').
import { useId } from "react";
import type { AvatarProvider } from "../../../src/shared/codes";
import {
  PROVIDER_VECTORS,
  SERVICE_VECTORS,
  type BrandVectorAsset,
  type ServiceBrandId,
} from "./brand-icon-data";

export type { ServiceBrandId };

export type BrandTint =
  | "neutral"
  | "orange"
  | "emerald"
  | "blue"
  | "indigo"
  | "violet"
  | "rose"
  | "teal"
  | "amber"
  | "sky"
  | "pink";

export type ProviderCatalogEntry = {
  readonly id: AvatarProvider;
  readonly label: string;
  readonly keywords: readonly string[];
  readonly tint: BrandTint;
};

/** Ordered list of 24 built-in AI agent / IDE / model providers (4x6 grid). */
export const PROVIDER_CATALOG: readonly ProviderCatalogEntry[] = [
  {
    id: "claude",
    label: "Claude",
    keywords: ["claude", "anthropic"],
    tint: "orange",
  },
  {
    id: "claudecode",
    label: "Claude Code",
    keywords: ["claude code", "claudecode", "claude-code"],
    tint: "orange",
  },
  {
    id: "openai",
    label: "OpenAI",
    keywords: ["openai", "chatgpt", "codex", "gpt"],
    tint: "emerald",
  },
  {
    id: "gemini",
    label: "Gemini",
    keywords: ["gemini", "google ai", "bard"],
    tint: "blue",
  },
  {
    id: "antigravity",
    label: "Antigravity",
    keywords: ["antigravity", "agy"],
    tint: "blue",
  },
  {
    id: "cursor",
    label: "Cursor",
    keywords: ["cursor"],
    tint: "neutral",
  },
  {
    id: "grok",
    label: "Grok",
    keywords: ["grok", "xai"],
    tint: "neutral",
  },
  {
    id: "grokbot",
    label: "GrokBot",
    keywords: ["grokbot", "grok bot", "grok-bot"],
    tint: "neutral",
  },
  {
    id: "muse",
    label: "Muse",
    keywords: ["muse"],
    tint: "blue",
  },
  {
    id: "hermes",
    label: "Hermes",
    keywords: ["hermes", "nous"],
    tint: "sky",
  },
  {
    id: "dots",
    label: "Dots",
    keywords: ["dots", "dots studio", "dotsstudio"],
    tint: "neutral",
  },
  {
    id: "windsurf",
    label: "Windsurf",
    keywords: ["windsurf", "codeium"],
    tint: "teal",
  },
  {
    id: "copilot",
    label: "Copilot",
    keywords: ["copilot", "github copilot"],
    tint: "blue",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    keywords: ["deepseek"],
    tint: "indigo",
  },
  {
    id: "perplexity",
    label: "Perplexity",
    keywords: ["perplexity"],
    tint: "teal",
  },
  {
    id: "mistral",
    label: "Mistral",
    keywords: ["mistral", "le chat"],
    tint: "amber",
  },
  {
    id: "cline",
    label: "Cline",
    keywords: ["cline"],
    tint: "neutral",
  },
  {
    id: "roocode",
    label: "Roo Code",
    keywords: ["roo code", "roocode", "roo-code"],
    tint: "indigo",
  },
  {
    id: "manus",
    label: "Manus",
    keywords: ["manus"],
    tint: "neutral",
  },
  {
    id: "openclaw",
    label: "OpenClaw",
    keywords: ["openclaw", "open claw", "open-claw"],
    tint: "rose",
  },
  {
    id: "devin",
    label: "Devin",
    keywords: ["devin", "cognition"],
    tint: "teal",
  },
  {
    id: "kiro",
    label: "Kiro",
    keywords: ["kiro"],
    tint: "violet",
  },
  {
    id: "qwen",
    label: "Qwen",
    keywords: ["qwen"],
    tint: "indigo",
  },
  {
    id: "ollama",
    label: "Ollama",
    keywords: ["ollama"],
    tint: "neutral",
  },
];

// Match more specific multi-word / compound names before shorter prefixes.
const PROVIDER_MATCH_ORDER: readonly {
  readonly id: AvatarProvider;
  readonly terms: readonly string[];
}[] = [
  { id: "claudecode", terms: ["claude code", "claudecode", "claude-code"] },
  { id: "grokbot", terms: ["grokbot", "grok bot", "grok-bot"] },
  { id: "antigravity", terms: ["antigravity"] },
  { id: "roocode", terms: ["roo code", "roocode", "roo-code"] },
  { id: "openclaw", terms: ["openclaw", "open claw", "open-claw"] },
  { id: "copilot", terms: ["github copilot", "copilot"] },
  { id: "claude", terms: ["claude", "anthropic"] },
  { id: "openai", terms: ["openai", "chatgpt", "codex"] },
  { id: "gemini", terms: ["gemini"] },
  { id: "cursor", terms: ["cursor"] },
  { id: "grok", terms: ["grok"] },
  { id: "muse", terms: ["muse"] },
  { id: "hermes", terms: ["hermes"] },
  { id: "dots", terms: ["dots"] },
  { id: "windsurf", terms: ["windsurf", "codeium"] },
  { id: "deepseek", terms: ["deepseek"] },
  { id: "perplexity", terms: ["perplexity"] },
  { id: "mistral", terms: ["mistral"] },
  { id: "cline", terms: ["cline"] },
  { id: "manus", terms: ["manus"] },
  { id: "devin", terms: ["devin"] },
  { id: "kiro", terms: ["kiro"] },
  { id: "qwen", terms: ["qwen"] },
  { id: "ollama", terms: ["ollama"] },
];

function containsToken(haystack: string, needle: string): boolean {
  if (needle.includes(" ") || needle.includes("-")) {
    return haystack.includes(needle);
  }
  const idx = haystack.indexOf(needle);
  if (idx === -1) return false;
  // Short words (<= 4 chars) require ASCII letter boundaries so e.g. "dots"
  // does not match inside an unrelated word, while "MuseBot" or "dots_ai" does.
  if (needle.length <= 4) {
    const before = idx > 0 ? (haystack[idx - 1] ?? "") : "";
    const after = haystack[idx + needle.length] ?? "";
    const leftOk = before === "" || !/[a-z]/.test(before);
    const rightOk = after === "" || !/[a-z]/.test(after) || needle.length >= 4;
    return leftOk && rightOk;
  }
  return true;
}

/** Auto-detect a built-in provider icon from an agent's name (or OAuth client name). */
export function matchAgentProvider(name: string): AvatarProvider | null {
  const lower = name.trim().toLowerCase();
  if (lower === "") return null;
  for (const rule of PROVIDER_MATCH_ORDER) {
    if (rule.terms.some((term) => containsToken(lower, term))) {
      return rule.id;
    }
  }
  // Exact-word fallback for short abbreviations like "gpt" or "xai".
  if (/\bgpt(?:-[0-9a-z]+)?\b/.test(lower)) return "openai";
  if (/\bxai\b/.test(lower)) return "grok";
  return null;
}

export function providerTintOf(provider: AvatarProvider): BrandTint {
  return (
    PROVIDER_CATALOG.find((entry) => entry.id === provider)?.tint ?? "neutral"
  );
}

export function providerLabelOf(provider: AvatarProvider): string {
  return (
    PROVIDER_CATALOG.find((entry) => entry.id === provider)?.label ?? provider
  );
}

type ServiceBrandMeta = {
  readonly tint: BrandTint;
  readonly names: readonly string[];
  readonly domains: readonly string[];
};

const SERVICE_META: Readonly<Record<ServiceBrandId, ServiceBrandMeta>> = {
  airbnb: { tint: "rose", names: ["airbnb"], domains: ["airbnb.com"] },
  anthropic: {
    tint: "orange",
    names: ["anthropic", "claude"],
    domains: ["anthropic.com", "claude.ai"],
  },
  apple: {
    tint: "neutral",
    names: ["apple", "icloud"],
    domains: ["apple.com", "icloud.com"],
  },
  atlassian: {
    tint: "blue",
    names: ["atlassian", "confluence", "bitbucket"],
    domains: ["atlassian.com", "atlassian.net", "bitbucket.org"],
  },
  aws: {
    tint: "amber",
    names: ["aws", "amazon web services"],
    domains: ["amazonaws.com", "aws.amazon.com"],
  },
  cloudflare: {
    tint: "orange",
    names: ["cloudflare"],
    domains: ["cloudflare.com"],
  },
  discord: {
    tint: "indigo",
    names: ["discord"],
    domains: ["discord.com", "discordapp.com"],
  },
  dropbox: { tint: "blue", names: ["dropbox"], domains: ["dropbox.com"] },
  figma: { tint: "orange", names: ["figma"], domains: ["figma.com"] },
  github: { tint: "neutral", names: ["github"], domains: ["github.com"] },
  gitlab: { tint: "orange", names: ["gitlab"], domains: ["gitlab.com"] },
  gmail: {
    tint: "rose",
    names: ["gmail", "google mail"],
    domains: ["gmail.com", "googlemail.com"],
  },
  google: {
    tint: "blue",
    names: ["google"],
    domains: ["google.com", "accounts.google.com"],
  },
  instagram: {
    tint: "pink",
    names: ["instagram"],
    domains: ["instagram.com"],
  },
  jira: { tint: "blue", names: ["jira"], domains: ["jira.com"] },
  linear: { tint: "indigo", names: ["linear"], domains: ["linear.app"] },
  microsoft: {
    tint: "sky",
    names: ["microsoft", "azure", "outlook", "office 365", "microsoft 365"],
    domains: ["microsoft.com", "outlook.com", "live.com", "hotmail.com"],
  },
  netflix: { tint: "rose", names: ["netflix"], domains: ["netflix.com"] },
  notion: {
    tint: "neutral",
    names: ["notion"],
    domains: ["notion.so", "notion.site"],
  },
  openai: {
    tint: "emerald",
    names: ["openai", "chatgpt"],
    domains: ["openai.com", "chatgpt.com"],
  },
  paypal: { tint: "blue", names: ["paypal"], domains: ["paypal.com"] },
  reddit: { tint: "orange", names: ["reddit"], domains: ["reddit.com"] },
  shopify: { tint: "emerald", names: ["shopify"], domains: ["shopify.com"] },
  spotify: { tint: "emerald", names: ["spotify"], domains: ["spotify.com"] },
  stripe: { tint: "indigo", names: ["stripe"], domains: ["stripe.com"] },
  supabase: {
    tint: "emerald",
    names: ["supabase"],
    domains: ["supabase.com", "supabase.io"],
  },
  telegram: {
    tint: "sky",
    names: ["telegram"],
    domains: ["telegram.org", "t.me"],
  },
  uber: { tint: "neutral", names: ["uber"], domains: ["uber.com"] },
  vercel: { tint: "neutral", names: ["vercel"], domains: ["vercel.com"] },
  x: {
    tint: "neutral",
    names: ["twitter", "x.com"],
    domains: ["x.com", "twitter.com"],
  },
  youtube: { tint: "rose", names: ["youtube"], domains: ["youtube.com"] },
  zoom: { tint: "blue", names: ["zoom"], domains: ["zoom.us", "zoom.com"] },
};

const SERVICE_MATCH_LIST: readonly ServiceBrandId[] = [
  // Specific entries before broader parents (gmail before google, jira before atlassian)
  "gmail",
  "jira",
  "github",
  "gitlab",
  "instagram",
  "stripe",
  "notion",
  "discord",
  "telegram",
  "linear",
  "vercel",
  "cloudflare",
  "aws",
  "microsoft",
  "figma",
  "paypal",
  "shopify",
  "supabase",
  "reddit",
  "youtube",
  "netflix",
  "spotify",
  "dropbox",
  "zoom",
  "anthropic",
  "openai",
  "atlassian",
  "airbnb",
  "uber",
  "apple",
  "x",
  "google",
];

function domainMatches(candidate: string, ruleDomain: string): boolean {
  const clean = candidate.trim().toLowerCase().replace(/^@/, "");
  return clean === ruleDomain || clean.endsWith(`.${ruleDomain}`);
}

/** Match a web service or integration brand from its display name and/or sender domains. */
export function matchServiceBrand(
  name?: string | null,
  domains?: readonly string[],
): ServiceBrandId | null {
  const allDomains: string[] = [];
  if (domains !== undefined) {
    for (const d of domains) {
      if (d.trim() !== "") allDomains.push(d.trim().toLowerCase());
    }
  }
  const trimmedName = (name ?? "").trim().toLowerCase();
  // If the name itself looks like an email or domain, include its host in domain matching.
  if (trimmedName.includes("@")) {
    const host = trimmedName.slice(trimmedName.lastIndexOf("@") + 1);
    if (host !== "") allDomains.push(host);
  } else if (trimmedName.includes(".")) {
    allDomains.push(trimmedName);
  }

  for (const id of SERVICE_MATCH_LIST) {
    const meta = SERVICE_META[id];
    if (
      allDomains.some((d) =>
        meta.domains.some((rule) => domainMatches(d, rule)),
      )
    ) {
      return id;
    }
  }

  if (trimmedName === "") return null;
  if (trimmedName === "x") return "x";
  for (const id of SERVICE_MATCH_LIST) {
    const meta = SERVICE_META[id];
    if (meta.names.some((kw) => trimmedName.includes(kw))) {
      return id;
    }
  }
  return null;
}

export function serviceTintOf(brand: ServiceBrandId): BrandTint {
  return SERVICE_META[brand].tint;
}

export function BrandVector({
  asset,
  className,
}: {
  asset: BrandVectorAsset;
  className?: string | undefined;
}) {
  const uid = useId();
  const safePrefix = uid.replace(/[^a-zA-Z0-9_-]/g, "");

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      {asset.paths.map((p, index) => {
        const fill = p.fill.startsWith("grad:")
          ? `url(#${safePrefix}-${p.fill.slice(5)})`
          : p.fill;
        return (
          <path
            key={index}
            d={p.d}
            fill={fill}
            fillRule={p.fillRule}
            clipRule={p.clipRule}
          />
        );
      })}
      {asset.gradients !== undefined && asset.gradients.length > 0 && (
        <defs>
          {asset.gradients.map((g) => (
            <linearGradient
              key={g.idSuffix}
              id={`${safePrefix}-${g.idSuffix}`}
              gradientUnits="userSpaceOnUse"
              x1={g.x1}
              y1={g.y1}
              x2={g.x2}
              y2={g.y2}
            >
              {g.stops.map((stop, stopIdx) => (
                <stop
                  key={stopIdx}
                  offset={stop.offset}
                  stopColor={stop.color}
                  stopOpacity={stop.opacity}
                />
              ))}
            </linearGradient>
          ))}
        </defs>
      )}
    </svg>
  );
}

export function ProviderVector({
  provider,
  className,
}: {
  provider: AvatarProvider;
  className?: string | undefined;
}) {
  return (
    <BrandVector asset={PROVIDER_VECTORS[provider]} className={className} />
  );
}

export function ServiceVector({
  brand,
  className,
}: {
  brand: ServiceBrandId;
  className?: string | undefined;
}) {
  return <BrandVector asset={SERVICE_VECTORS[brand]} className={className} />;
}
