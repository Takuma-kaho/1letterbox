// Server-side HTML mail sanitizer with a single-pass tokenizer, strict
// tag/attribute/CSS allowlists, and opt-in external image loading. Pure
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
  "center",
  "font",
  "small",
  "big",
  "sub",
  "sup",
  "mark",
  "abbr",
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
  "dl",
  "dt",
  "dd",
  "table",
  "caption",
  "colgroup",
  "col",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "header",
  "footer",
  "main",
  "section",
  "article",
  "aside",
  "figure",
  "figcaption",
  "a",
  "img",
]);

const VOID_TAGS = new Set(["br", "hr", "img", "col"]);
const CELL_ATTRS = ["colspan", "rowspan"] as const;
const TABLE_LIKE_TAGS = new Set([
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "td",
  "th",
  "col",
  "colgroup",
]);

const SAFE_CSS_PROPERTIES = new Set([
  "color",
  "background",
  "background-color",
  "font",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "font-variant",
  "line-height",
  "letter-spacing",
  "text-align",
  "text-decoration",
  "text-transform",
  "white-space",
  "word-break",
  "word-wrap",
  "overflow-wrap",
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "padding",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "width",
  "min-width",
  "max-width",
  "height",
  "min-height",
  "max-height",
  "box-sizing",
  "border",
  "border-top",
  "border-right",
  "border-bottom",
  "border-left",
  "border-width",
  "border-style",
  "border-color",
  "border-radius",
  "border-top-left-radius",
  "border-top-right-radius",
  "border-bottom-left-radius",
  "border-bottom-right-radius",
  "border-collapse",
  "border-spacing",
  "display",
  "vertical-align",
  "list-style",
  "list-style-type",
  "opacity",
  "overflow",
  "overflow-x",
  "overflow-y",
  "justify-content",
  "align-items",
  "gap",
  "flex-direction",
  "flex-wrap",
  "box-shadow",
]);

const SAFE_DISPLAY_VALUES = new Set([
  "block",
  "inline",
  "inline-block",
  "table",
  "table-row",
  "table-cell",
  "table-row-group",
  "table-header-group",
  "table-footer-group",
  "flex",
  "inline-flex",
  "list-item",
  "none",
]);

const SAFE_ALIGN_VALUES = new Set(["left", "center", "right", "justify"]);
const SAFE_VALIGN_VALUES = new Set(["top", "middle", "bottom", "baseline"]);
const SAFE_DIR_VALUES = new Set(["ltr", "rtl", "auto"]);
const SAFE_DIM_RE = /^\d{1,4}(?:\.\d+)?(?:%|px)?$/i;
const SAFE_INT_RE = /^\d{1,3}$/;
const SAFE_COLOR_RE =
  /^(?:#[0-9a-f]{3,8}|[a-z]{3,24}|rgba?\(\s*\d{1,3}%?\s*,\s*\d{1,3}%?\s*,\s*\d{1,3}%?(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\))$/i;
const SAFE_FONT_SIZE_RE = /^[+-]?\d{1,2}$/;
const SAFE_FONT_FACE_RE = /^[a-z0-9\s,'"-]{1,120}$/i;
const UNSAFE_CSS_VALUE_RE =
  /(?:url\s*\(|expression\s*\(|@import|javascript:|vbscript:|behavior\s*:|-moz-binding|\/\*|\\)/i;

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

/**
 * Filter inline CSS declarations down to an explicit safe subset so graphical
 * emails keep readable layout/typography while blocking trackers (url()),
 * positioning overlays, and script/expression constructs.
 */
function sanitizeInlineStyle(rawStyle: string | undefined): string | null {
  if (rawStyle === undefined) return null;
  const decoded = stripAsciiControl(decodeBasicEntities(rawStyle));
  if (decoded === "") return null;

  const safeDecls: string[] = [];
  for (const part of decoded.split(";")) {
    const colon = part.indexOf(":");
    if (colon <= 0) continue;
    const prop = part.slice(0, colon).trim().toLowerCase();
    const value = part.slice(colon + 1).trim();
    if (prop === "" || value === "" || value.length > 300) continue;
    if (!SAFE_CSS_PROPERTIES.has(prop)) continue;
    if (UNSAFE_CSS_VALUE_RE.test(value)) continue;
    if (/[<>]/.test(value)) continue;

    if (prop === "display") {
      const normalized = value
        .replace(/\s*!important\s*$/i, "")
        .trim()
        .toLowerCase();
      if (!SAFE_DISPLAY_VALUES.has(normalized)) continue;
    }

    safeDecls.push(`${prop}:${value}`);
  }
  return safeDecls.length === 0 ? null : safeDecls.join(";");
}

function safePresentationAttrs(
  tag: string,
  attrs: Map<string, string>,
): string[] {
  const out: string[] = [];

  const style = sanitizeInlineStyle(attrs.get("style"));
  if (style !== null) out.push(`style="${escapeHtml(style)}"`);

  const dir = attrs.get("dir")?.trim().toLowerCase();
  if (dir !== undefined && SAFE_DIR_VALUES.has(dir)) {
    out.push(`dir="${dir}"`);
  }

  const align = attrs.get("align")?.trim().toLowerCase();
  if (align !== undefined && SAFE_ALIGN_VALUES.has(align)) {
    out.push(`align="${align}"`);
  }

  if (TABLE_LIKE_TAGS.has(tag)) {
    const valign = attrs.get("valign")?.trim().toLowerCase();
    if (valign !== undefined && SAFE_VALIGN_VALUES.has(valign)) {
      out.push(`valign="${valign}"`);
    }
    const bgcolor = stripAsciiControl(
      decodeBasicEntities(attrs.get("bgcolor") ?? ""),
    );
    if (bgcolor !== "" && SAFE_COLOR_RE.test(bgcolor)) {
      out.push(`bgcolor="${escapeHtml(bgcolor)}"`);
    }
    const width = attrs.get("width")?.trim();
    if (width !== undefined && SAFE_DIM_RE.test(width)) {
      out.push(`width="${escapeHtml(width)}"`);
    }
    const height = attrs.get("height")?.trim();
    if (height !== undefined && SAFE_DIM_RE.test(height)) {
      out.push(`height="${escapeHtml(height)}"`);
    }
    if (tag === "table") {
      for (const attr of ["cellpadding", "cellspacing", "border"] as const) {
        const val = attrs.get(attr)?.trim();
        if (val !== undefined && SAFE_INT_RE.test(val)) {
          out.push(`${attr}="${val}"`);
        }
      }
      if (attrs.get("role")?.trim().toLowerCase() === "presentation") {
        out.push('role="presentation"');
      }
    }
    if (tag === "td" || tag === "th") {
      for (const key of CELL_ATTRS) {
        const val = attrs.get(key)?.trim();
        if (val !== undefined && /^\d{1,2}$/.test(val)) {
          out.push(`${key}="${val}"`);
        }
      }
    }
  } else if (tag === "img") {
    const width = attrs.get("width")?.trim();
    if (width !== undefined && SAFE_DIM_RE.test(width)) {
      out.push(`width="${escapeHtml(width)}"`);
    }
    const height = attrs.get("height")?.trim();
    if (height !== undefined && SAFE_DIM_RE.test(height)) {
      out.push(`height="${escapeHtml(height)}"`);
    }
  } else if (tag === "font") {
    const color = stripAsciiControl(
      decodeBasicEntities(attrs.get("color") ?? ""),
    );
    if (color !== "" && SAFE_COLOR_RE.test(color)) {
      out.push(`color="${escapeHtml(color)}"`);
    }
    const size = attrs.get("size")?.trim();
    if (size !== undefined && SAFE_FONT_SIZE_RE.test(size)) {
      out.push(`size="${escapeHtml(size)}"`);
    }
    const face = stripAsciiControl(
      decodeBasicEntities(attrs.get("face") ?? ""),
    );
    if (face !== "" && SAFE_FONT_FACE_RE.test(face)) {
      out.push(`face="${escapeHtml(face)}"`);
    }
  }

  return out;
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
 * Sanitize untrusted HTML mail content in a single pass using strict tag,
 * attribute, and inline CSS allowlists. Drops dangerous containers and their
 * contents, blocks external images unless allowExternalImages is true, and
 * wraps the output in a CSP-hardened HTML document for rendering inside a
 * sandboxed iframe.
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
    const presentation = safePresentationAttrs(tag, attrs);

    if (tag === "a") {
      const href = attrs.get("href");
      const safe = href === undefined ? null : safeUrl(href, true);
      const parts: string[] = [];
      if (safe !== null) {
        parts.push(
          `href="${escapeHtml(safe)}"`,
          'target="_blank"',
          'rel="noopener noreferrer"',
        );
      }
      parts.push(...presentation);
      out.push(parts.length === 0 ? "<a>" : `<a ${parts.join(" ")}>`);
    } else if (tag === "img") {
      const src = attrs.get("src");
      const alt = decodeBasicEntities(attrs.get("alt") ?? "");
      const safe = src === undefined ? null : safeUrl(src, false);
      if (safe === null) continue;
      if (!options.allowExternalImages) {
        hasBlockedImages = true;
        if (alt !== "") out.push(`<span>[${escapeHtml(alt)}]</span>`);
      } else {
        const parts = [
          `src="${escapeHtml(safe)}"`,
          `alt="${escapeHtml(alt)}"`,
          ...presentation,
        ];
        out.push(`<img ${parts.join(" ")}>`);
      }
    } else {
      out.push(
        presentation.length === 0
          ? `<${tag}>`
          : `<${tag} ${presentation.join(" ")}>`,
      );
    }
  }

  const csp = options.allowExternalImages
    ? "default-src 'none'; img-src https: http:; style-src 'unsafe-inline'"
    : "default-src 'none'; style-src 'unsafe-inline'";

  const baseCss = [
    "*{box-sizing:border-box}",
    "html,body{margin:0;padding:0;background:#fff;color:#18181b;font:14px/1.65 system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;word-break:break-word;overflow-wrap:anywhere}",
    "body{padding:18px 22px}",
    "img{max-width:100%;height:auto;border:0}",
    "table{max-width:100%}",
    "a{color:#2563eb}",
    "pre{overflow-x:auto;background:#f4f4f5;padding:10px 12px;border-radius:8px}",
    "blockquote{margin:8px 0;padding-left:12px;border-left:3px solid #e4e4e7;color:#52525b}",
  ].join("");

  const html = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><style>${baseCss}</style></head><body>${out.join("")}</body></html>`;
  return { html, has_blocked_images: hasBlockedImages };
}
