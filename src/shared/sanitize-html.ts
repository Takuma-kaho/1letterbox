// Server-side HTML mail sanitizer with a single-pass tokenizer, strict
// tag/attribute allowlists, and default external image blocking. Pure
// TypeScript so it runs inside Cloudflare Workers with zero DOM dependencies.
// Rendered inside a sandboxed iframe on the screen for defense in depth (SEC09).
// See docs/04_design/02_internal/04_screen_detail.md「3-3. S11 メール」 and
// docs/05_development/01_coding_rules.md「5-1. 守りに関わる決まり」

const DROP_CONTAINER_TAGS = new Set([
  "script",
  "style",
  "iframe",
  "frame",
  "frameset",
  "object",
  "applet",
  "noscript",
  "template",
  "svg",
  "math",
  "form",
  "button",
  "select",
  "textarea",
  "audio",
  "video",
  "head",
  "title",
]);

const DROP_VOID_TAGS = new Set([
  "meta",
  "link",
  "base",
  "embed",
  "input",
  "source",
  "track",
]);

const ALLOWED_TAGS = new Set([
  "p",
  "div",
  "span",
  "br",
  "hr",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "del",
  "code",
  "pre",
  "blockquote",
  "ul",
  "ol",
  "li",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "a",
  "img",
]);

const VOID_TAGS = new Set(["br", "hr", "img"]);
const CELL_ATTRS = ["colspan", "rowspan"] as const;

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function decodeCodePoint(cp: number): string {
  if (cp <= 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return "";
  return String.fromCodePoint(cp);
}

function decodeBasicEntities(text: string): string {
  return text.replace(
    /&(amp|lt|gt|quot|apos|#39|#x[0-9a-f]+|#\d+);?/gi,
    (full, body: string) => {
      const lower = body.toLowerCase();
      if (lower === "amp") return "&";
      if (lower === "lt") return "<";
      if (lower === "gt") return ">";
      if (lower === "quot") return '"';
      if (lower === "apos" || lower === "#39") return "'";
      if (lower.startsWith("#x")) {
        return decodeCodePoint(Number.parseInt(lower.slice(2), 16));
      }
      if (lower.startsWith("#")) {
        return decodeCodePoint(Number.parseInt(lower.slice(1), 10));
      }
      return full;
    },
  );
}

function stripAsciiControl(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) out += value[i] ?? "";
  }
  return out.trim();
}

function safeUrl(raw: string, allowMailto: boolean): string | null {
  const cleaned = stripAsciiControl(decodeBasicEntities(raw));
  const lower = cleaned.toLowerCase();
  if (lower.startsWith("https://") || lower.startsWith("http://")) {
    return cleaned;
  }
  if (allowMailto && lower.startsWith("mailto:")) return cleaned;
  return null;
}

function parseAttributes(rawAttrs: string): Map<string, string> {
  const map = new Map<string, string>();
  const attrRe =
    /([a-zA-Z0-9:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const match of rawAttrs.matchAll(attrRe)) {
    const name = match[1]?.toLowerCase();
    if (name === undefined) continue;
    const value = match[2] ?? match[3] ?? match[4] ?? "";
    map.set(name, value);
  }
  return map;
}

function findTagEnd(html: string, lt: number): number {
  let quote: '"' | "'" | null = null;
  for (let i = lt + 1; i < html.length; i += 1) {
    const ch = html[i];
    if (quote !== null) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

export type SanitizedHtmlResult = {
  html: string;
  has_blocked_images: boolean;
};

/**
 * Sanitize untrusted HTML mail content in a single pass using strict tag and
 * attribute allowlists. Drops dangerous containers and their contents, blocks
 * external images unless allowExternalImages is true, and wraps the output in
 * a CSP-hardened HTML document for rendering inside a sandboxed iframe.
 */
export function sanitizeMailHtml(
  rawHtml: string,
  options: { allowExternalImages: boolean },
): SanitizedHtmlResult {
  let hasBlockedImages = false;
  const out: string[] = [];
  let dropDepth = 0;
  let i = 0;

  while (i < rawHtml.length) {
    if (rawHtml.startsWith("<!--", i)) {
      const end = rawHtml.indexOf("-->", i + 4);
      i = end === -1 ? rawHtml.length : end + 3;
      continue;
    }
    const lt = rawHtml.indexOf("<", i);
    if (lt === -1) {
      if (dropDepth === 0) {
        out.push(escapeHtml(decodeBasicEntities(rawHtml.slice(i))));
      }
      break;
    }
    if (lt > i && dropDepth === 0) {
      out.push(escapeHtml(decodeBasicEntities(rawHtml.slice(i, lt))));
    }
    const nextChar = rawHtml[lt + 1] ?? "";
    if (!/[a-zA-Z/!?]/.test(nextChar)) {
      if (dropDepth === 0) out.push("&lt;");
      i = lt + 1;
      continue;
    }
    const gt = findTagEnd(rawHtml, lt);
    if (gt === -1) {
      if (dropDepth === 0) {
        out.push(escapeHtml(decodeBasicEntities(rawHtml.slice(lt))));
      }
      break;
    }
    const token = rawHtml.slice(lt + 1, gt).trim();
    i = gt + 1;

    const match = /^(\/?)([a-zA-Z][a-zA-Z0-9]*)([\s\S]*)$/.exec(token);
    if (match === null) continue;
    const isClose = match[1] === "/";
    const tag = (match[2] ?? "").toLowerCase();
    const rawAttrs = match[3] ?? "";
    const isSelfClosing = rawAttrs.trimEnd().endsWith("/");

    if (DROP_VOID_TAGS.has(tag)) continue;
    if (DROP_CONTAINER_TAGS.has(tag)) {
      if (isClose) {
        if (dropDepth > 0) dropDepth -= 1;
      } else if (!isSelfClosing) {
        dropDepth += 1;
      }
      continue;
    }
    if (dropDepth > 0 || !ALLOWED_TAGS.has(tag)) continue;

    if (isClose) {
      if (!VOID_TAGS.has(tag)) out.push(`</${tag}>`);
      continue;
    }

    const attrs = parseAttributes(rawAttrs);
    if (tag === "a") {
      const href = attrs.get("href");
      const safe = href === undefined ? null : safeUrl(href, true);
      out.push(
        safe === null
          ? "<a>"
          : `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">`,
      );
    } else if (tag === "img") {
      const src = attrs.get("src");
      const alt = decodeBasicEntities(attrs.get("alt") ?? "");
      const safe = src === undefined ? null : safeUrl(src, false);
      if (safe === null) continue;
      if (!options.allowExternalImages) {
        hasBlockedImages = true;
        if (alt !== "") out.push(`<span>[${escapeHtml(alt)}]</span>`);
      } else {
        out.push(`<img src="${escapeHtml(safe)}" alt="${escapeHtml(alt)}">`);
      }
    } else if (tag === "td" || tag === "th") {
      const parts: string[] = [];
      for (const key of CELL_ATTRS) {
        const val = attrs.get(key);
        if (val !== undefined && /^\d{1,2}$/.test(val)) {
          parts.push(`${key}="${val}"`);
        }
      }
      out.push(parts.length === 0 ? `<${tag}>` : `<${tag} ${parts.join(" ")}>`);
    } else {
      out.push(`<${tag}>`);
    }
  }

  const csp = options.allowExternalImages
    ? "default-src 'none'; img-src https: http:; style-src 'unsafe-inline'"
    : "default-src 'none'; style-src 'unsafe-inline'";

  const html = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><style>body{margin:0;padding:12px;font:14px/1.6 system-ui,sans-serif;color:#000;background:#fff;word-break:break-word}img{max-width:100%;height:auto}a{color:#2563eb}pre{overflow-x:auto;background:#f4f4f5;padding:8px;border-radius:6px}</style></head><body>${out.join("")}</body></html>`;
  return { html, has_blocked_images: hasBlockedImages };
}
