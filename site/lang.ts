// Which language folder of the website a visitor should see. Japanese lives at
// the root; every other language has a folder (/en/, /ko/, ...) built by
// scripts/build-site.mjs, which also lists the pages each folder has.

/** Language folders, in the order of the site's language menu. */
export const LANG_DIRS = [
  "en",
  "ko",
  "zh-hans",
  "zh-hant",
  "es",
  "pt",
  "fr",
  "de",
] as const;
export type LangDir = (typeof LANG_DIRS)[number];

function isLangDir(v: string): v is LangDir {
  return LANG_DIRS.some((d) => d === v);
}

/** The folder for a language tag, "" for Japanese, or null when unsupported. */
export function dirFor(tag: string): LangDir | "" | null {
  const t = tag.trim().toLowerCase();
  const primary = t.split("-")[0] ?? "";
  if (primary === "ja") return "";
  if (primary === "zh")
    return /-(hant|tw|hk|mo)\b/.test(t) ? "zh-hant" : "zh-hans";
  return isLangDir(primary) ? primary : null;
}

/**
 * The folder to send a first-time visitor to, from Accept-Language: the first
 * supported language by preference. Visitors who prefer only languages the site
 * does not have get English; without the header they stay on Japanese ("").
 */
export function pickLanguage(header: string | null): LangDir | "" {
  if (!header?.trim()) return "";
  const prefs = header
    .split(",")
    .map((part, i) => {
      const [tag = "", ...params] = part.split(";");
      const q = params
        .map((p) => p.trim())
        .find((p) => p.startsWith("q="))
        ?.slice(2);
      return { tag: tag.trim(), q: q === undefined ? 1 : Number(q), i };
    })
    .filter((p) => p.tag && p.tag !== "*" && p.q > 0)
    .sort((a, b) => b.q - a.q || a.i - b.i);
  if (!prefs.length) return "";
  for (const p of prefs) {
    const dir = dirFor(p.tag);
    if (dir !== null) return dir;
  }
  return "en";
}

/** The language folder a path is already in, if any. */
export function dirOfPath(pathname: string): LangDir | null {
  const first = pathname.split("/")[1] ?? "";
  return isLangDir(first) ? first : null;
}

/** Paths that are never pages, so never sent to a language folder. */
const NOT_PAGES = ["/assets/", "/api/", "/go/", "/cdn-cgi/", "/_langs.json"];

let pagesCache: Promise<Partial<Record<LangDir, string[]>>> | undefined;

/** The pages each language folder has, from the list the site build writes. */
function langPages(
  assets: Fetcher,
  origin: string,
): Promise<Partial<Record<LangDir, string[]>>> {
  pagesCache ??= assets
    .fetch(new Request(`${origin}/_langs.json`))
    .then((r) => (r.ok ? r.json() : {}))
    .then((v) => (v && typeof v === "object" ? v : {}))
    .catch(() => ({}));
  return pagesCache;
}

/** Forget the cached page list (for tests). */
export function resetLangPages(): void {
  pagesCache = undefined;
}

/**
 * Sends a visitor on a Japanese (root) page to the same page in their language:
 * the one they chose in the language menu (the `lang` cookie), or else the one
 * their browser prefers. Pages already in a language folder are left alone, and
 * so are pages not yet translated into that language.
 */
export async function languageRedirect(
  request: Request,
  assets: Fetcher,
): Promise<Response | null> {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const url = new URL(request.url);
  const path = url.pathname;
  if (dirOfPath(path) || NOT_PAGES.some((p) => path.startsWith(p))) return null;
  const chosen = /(?:^|;\s*)lang=([^;]+)/.exec(
    request.headers.get("Cookie") ?? "",
  )?.[1];
  const dir =
    chosen !== undefined
      ? (dirFor(chosen) ?? "")
      : pickLanguage(request.headers.get("Accept-Language"));
  if (!dir) return null;
  const pages = await langPages(assets, url.origin);
  if (!pages[dir]?.includes(path)) return null;
  return new Response(null, {
    status: 302,
    headers: {
      Location: `/${dir}${path}${url.search}`,
      Vary: "Accept-Language, Cookie",
      "Cache-Control": "private, no-store",
    },
  });
}
