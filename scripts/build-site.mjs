// Builds the website (site/dist) from the Japanese pages in site/public and the
// translations in site/i18n/<lang>.json.
//
// Japanese stays at the root (/, /help/, ...). Each other language gets its own
// folder (/en/, /ko/, ...). A page is translated piece by piece: every block of
// text (a paragraph, a list item, a button, ...) is looked up by its Japanese
// HTML in the dictionary. A page whose pieces are not all translated yet is left
// out of that language, and links to it keep pointing at the Japanese page.
// Strings inside the scripts are written as T("日本語") and looked up the same way.
//
//   node scripts/build-site.mjs            build site/dist
//   node scripts/build-site.mjs --extract  also add the missing pieces to the
//                                          dictionaries (with empty values)
//   node scripts/build-site.mjs --report   list the pages still missing pieces
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parse, parseFragment, serialize } from "parse5";
import { preprocessCSS, resolveConfig } from "vite";
import { licenseText } from "./licenses.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "site/public");
const OUT = path.join(ROOT, "site/dist");
const DICTS = path.join(ROOT, "site/i18n");
const EXTRACT = process.argv.includes("--extract");
const REPORT = process.argv.includes("--report");

const LANGS = [
  { code: "ja", dir: "", label: "日本語" },
  { code: "en", dir: "en", label: "English" },
  { code: "ko", dir: "ko", label: "한국어" },
  { code: "zh-Hans", dir: "zh-hans", label: "简体中文" },
  { code: "zh-Hant", dir: "zh-hant", label: "繁體中文" },
  { code: "es", dir: "es", label: "Español" },
  { code: "pt", dir: "pt", label: "Português" },
  { code: "fr", dir: "fr", label: "Français" },
  { code: "de", dir: "de", label: "Deutsch" },
];
const OTHER = LANGS.slice(1);

const JA = /[\u3040-\u30ff\u3400-\u9fff\uff01-\uff5e]/;
const INLINE = new Set([
  "a",
  "b",
  "strong",
  "em",
  "i",
  "code",
  "br",
  "span",
  "small",
  "mark",
  "kbd",
  "sup",
  "sub",
  "u",
  "s",
]);
const SKIP = new Set(["script", "style", "svg", "noscript", "template"]);
const ATTRS = ["title", "alt", "placeholder", "aria-label"];
/** Legal pages: in other languages they are reference translations. */
const LEGAL = new Set([
  "privacy/index.html",
  "terms/index.html",
  "tokushoho/index.html",
]);
/** Paths that are not pages: never moved under a language folder. */
const NOT_PAGES = ["/assets/", "/api/", "/go/", "/cdn-cgi/"];

const norm = (s) => s.replace(/\s+/g, " ").trim();
const attr = (el, name) => el.attrs?.find((a) => a.name === name);
const isEl = (n) => typeof n.tagName === "string";

function inlineOnly(node) {
  return (node.childNodes ?? []).every(
    (c) => !isEl(c) || (INLINE.has(c.tagName) && inlineOnly(c)),
  );
}
function hasJa(node) {
  if (node.nodeName === "#text") return JA.test(node.value);
  return (node.childNodes ?? []).some(hasJa);
}
const innerHtml = (node) => serialize(node);

/** Every translatable piece of a page, with a way to put the translation in. */
function pieces(doc) {
  const out = [];
  const walk = (node) => {
    if (isEl(node)) {
      if (SKIP.has(node.tagName) || attr(node, "translate")?.value === "no")
        return;
      for (const name of ATTRS) {
        const a = attr(node, name);
        if (a && JA.test(a.value))
          out.push({ key: norm(a.value), put: (t) => (a.value = t) });
      }
      if (node.tagName === "meta") {
        const a = attr(node, "content");
        const n =
          attr(node, "name")?.value ?? attr(node, "property")?.value ?? "";
        if (a && /description|title/.test(n) && JA.test(a.value))
          out.push({ key: norm(a.value), put: (t) => (a.value = t) });
      }
      if (
        node.tagName !== "body" &&
        node.tagName !== "html" &&
        inlineOnly(node) &&
        hasJa(node)
      ) {
        out.push({
          key: norm(innerHtml(node)),
          put: (t) => {
            node.childNodes = parseFragment(t).childNodes;
            for (const c of node.childNodes) c.parentNode = node;
          },
        });
        return;
      }
    } else if (node.nodeName === "#text" && JA.test(node.value)) {
      const lead = node.value.match(/^\s*/)[0],
        tail = node.value.match(/\s*$/)[0];
      out.push({
        key: norm(node.value),
        put: (t) => (node.value = lead + t + tail),
      });
      return;
    }
    for (const c of node.childNodes ?? []) walk(c);
    if (node.content) walk(node.content);
  };
  walk(doc);
  return out;
}

function findAll(node, pred, acc = []) {
  if (isEl(node) && pred(node)) acc.push(node);
  for (const c of node.childNodes ?? []) findAll(c, pred, acc);
  return acc;
}

/** "/help/" -> "help/index.html" style keys for the page list. */
const pageUrl = (rel) =>
  "/" + rel.replace(/index\.html$/, "").replace(/\.html$/, ".html");

function readDict(code) {
  const file = path.join(DICTS, `${code}.json`);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
}

/** Japanese app text -> translated app text, from the app's own locale files. */
function appDict(code) {
  const flat = (o, p = "", acc = {}) => {
    for (const [k, v] of Object.entries(o)) {
      if (typeof v === "string") acc[p + k] = v;
      else flat(v, `${p}${k}.`, acc);
    }
    return acc;
  };
  const read = (c) =>
    JSON.parse(
      fs.readFileSync(path.join(ROOT, "locales", `${c}.json`), "utf8"),
    );
  const ja = flat(read("ja")),
    other = flat(read(code));
  // The same Japanese can mean different things; screen labels win over codes
  // and messages, since the demo shows screens.
  const rank = (k) =>
    k.startsWith("screens.home.") ? 0 : k.startsWith("screens.") ? 1 : 2;
  const keys = Object.keys(ja).sort((a, b) => rank(a) - rank(b));
  const out = {};
  for (const k of keys) if (other[k] && !(ja[k] in out)) out[ja[k]] = other[k];
  return out;
}

/** T("...") strings used by a script. */
function scriptKeys(js) {
  const keys = new Set();
  for (const m of js.matchAll(
    /\bT\(\s*(["'])((?:(?!\1)[^\\]|\\.)*)\1\s*,?\s*\)/g,
  ))
    keys.add(m[2].replace(/\\(.)/g, "$1"));
  return [...keys];
}

/** The hero demo replays captured app markup; translate its text and attributes. */
function heroKeys(js) {
  const keys = new Set();
  for (const m of js.matchAll(/>([^<>'"`\n]*?)</g))
    if (JA.test(m[1])) keys.add(norm(m[1]));
  for (const m of js.matchAll(/(?:aria-label|title|placeholder)="([^"]*)"/g))
    if (JA.test(m[1])) keys.add(norm(m[1]));
  return [...keys];
}
function translateHero(js, look) {
  const esc = (t) => t.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  return js
    .replace(/>([^<>'"`\n]*?)</g, (all, text) => {
      if (!JA.test(text)) return all;
      const t = look(norm(text));
      if (t === undefined) return all;
      const lead = text.match(/^\s*/)[0],
        tail = text.match(/\s*$/)[0];
      return `>${lead}${esc(t)}${tail}<`;
    })
    .replace(/(aria-label|title|placeholder)="([^"]*)"/g, (all, n, v) => {
      const t = JA.test(v) ? look(norm(v)) : undefined;
      return t === undefined ? all : `${n}="${esc(t).replace(/"/g, "&quot;")}"`;
    });
}

// Use the mail screen's Select styles without shipping React on the static site.
async function buildLocaleStyles() {
  const web = path.join(ROOT, "web/src");
  const css = path.join(web, "components/Select.module.css");
  const config = await resolveConfig(
    {
      configFile: false,
      envDir: false,
      css: { modules: { generateScopedName: "langsw_[local]" } },
    },
    "build",
  );
  const { code } = await preprocessCSS(
    fs.readFileSync(css, "utf8"),
    css,
    config,
  );
  const tokens = fs.readFileSync(path.join(web, "styles/tokens.css"), "utf8");
  const local = fs.readFileSync(path.join(SRC, "assets/locale.css"), "utf8");
  fs.writeFileSync(
    path.join(OUT, "assets/locale.css"),
    [tokens, code, local].join("\n"),
  );
}

function langMenu(links, current, label) {
  const icon = (name, content) =>
    `<svg class="langsw_${name}" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.75" aria-hidden="true">${content}</svg>`;
  const globe = icon(
    "icon",
    '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a16 16 0 0 1 0 20M12 2a16 16 0 0 0 0 20"/>',
  );
  const chevron = icon("chevron", '<path d="m6 9 6 6 6-6"/>');
  const check = icon("check", '<path d="M20 6 9 17l-5-5"/>');
  const trigger = `<button id="language" type="button" class="langsw_trigger" role="combobox"
    aria-label="${label}" aria-haspopup="listbox" aria-controls="languages" aria-expanded="false">
    <span class="langsw_valueMain">${globe}<span class="langsw_valueText">${current.label}</span></span>${chevron}
  </button>`;
  const options = LANGS.map(({ code, label }) => {
    const selected = current.code === code;
    return `<button type="button" role="option" tabindex="-1" lang="${code}" id="language-${code}"
      class="langsw_option${selected ? " langsw_optionSelected" : ""}" aria-selected="${selected}"
      value="${links[code] ?? ""}"${links[code] ? "" : " disabled"}>
      <span class="langsw_optionLabel">${label}</span>${selected ? check : ""}
    </button>`;
  }).join("");
  const menu = `<div id="languages" role="listbox" class="langsw_menu" aria-label="${label}" hidden>${options}</div>
    <script type="module" src="/assets/language-select.js"></script>`;
  return { trigger, menu };
}

async function build() {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.cpSync(SRC, OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, "licenses.txt"), licenseText(ROOT));
  await buildLocaleStyles();

  const pages = [];
  const walkDir = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walkDir(p);
      else if (e.name.endsWith(".html")) pages.push(path.relative(SRC, p));
    }
  };
  walkDir(SRC);

  const scripts = {};
  for (const f of fs.readdirSync(path.join(SRC, "assets")))
    if (f.endsWith(".js"))
      scripts[f] = fs.readFileSync(path.join(SRC, "assets", f), "utf8");

  const menuLabels = { ja: "言語" };
  const report = {};
  const available = {}; // lang -> Set of page urls
  const built = {}; // lang -> rel -> doc
  for (const lang of OTHER) {
    const dict = readDict(lang.code);
    const app = appDict(lang.code);
    menuLabels[lang.code] = app["言語"];
    const look = (k) => (dict[k] ? dict[k] : app[k]);
    const missing = new Set();
    available[lang.code] = new Set();
    built[lang.code] = {};

    // The hero demo, one copy per language.
    const hero = scripts["hero-app.js"];
    const heroMissing = heroKeys(hero).filter((k) => look(k) === undefined);
    heroMissing.forEach((k) => missing.add(k));
    fs.writeFileSync(
      path.join(OUT, "assets", `hero-app.${lang.dir}.js`),
      translateHero(hero, look),
    );

    for (const rel of pages) {
      const doc = parse(fs.readFileSync(path.join(SRC, rel), "utf8"));
      const list = pieces(doc);
      const used = findAll(doc, (n) => n.tagName === "script" && attr(n, "src"))
        .map((n) => path.basename(attr(n, "src").value))
        .filter((f) => scripts[f]);
      const jsKeys = [...new Set(used.flatMap((f) => scriptKeys(scripts[f])))];
      const lacking = [...list.map((p) => p.key), ...jsKeys].filter(
        (k) => !dict[k] && !app[k],
      );
      if (LEGAL.has(rel) && !dict.__legal_note) lacking.push("__legal_note");
      if (lacking.length) {
        if (REPORT && lang === OTHER[0])
          console.log(`  ${rel}: ${lacking.length}`);
        lacking.forEach((k) => missing.add(k));
        continue;
      }
      for (const p of list) p.put(look(p.key));
      if (LEGAL.has(rel)) {
        const date = findAll(doc, (n) => attr(n, "class")?.value === "up")[0];
        if (!date) throw new Error(`Missing revision date in ${rel}`);
        const siblings = date.parentNode.childNodes;
        const [note] = parseFragment('<p class="refnote"></p>').childNodes;
        note.parentNode = date.parentNode;
        note.childNodes = [
          { nodeName: "#text", value: dict.__legal_note, parentNode: note },
        ];
        siblings.splice(siblings.indexOf(date) + 1, 0, note);
      }
      const t = Object.fromEntries(jsKeys.map((k) => [k, look(k)]));
      built[lang.code][rel] = { doc, t };
      available[lang.code].add(pageUrl(rel));
    }
    report[lang.code] = missing;
    if (EXTRACT && missing.size) {
      for (const k of missing) if (!(k in dict)) dict[k] = "";
      fs.mkdirSync(DICTS, { recursive: true });
      fs.writeFileSync(
        path.join(DICTS, `${lang.code}.json`),
        JSON.stringify(dict, null, 2) + "\n",
      );
    }
  }
  available.ja = new Set(pages.map(pageUrl));

  const prefixed = (lang, url) => (lang.dir ? `/${lang.dir}${url}` : url);
  const linksFor = (url) =>
    Object.fromEntries(
      LANGS.filter((l) => available[l.code].has(url)).map((l) => [
        l.code,
        prefixed(l, url),
      ]),
    );

  const finish = (lang, rel, doc, t) => {
    const url = pageUrl(rel);
    const html = findAll(doc, (n) => n.tagName === "html")[0];
    const head = findAll(doc, (n) => n.tagName === "head")[0];
    const lh = attr(html, "lang");
    if (lh) lh.value = lang.code;
    if (lang.dir) {
      for (const a of findAll(
        doc,
        (n) => n.tagName === "a" && attr(n, "href"),
      )) {
        const h = attr(a, "href");
        const target = h.value.split(/[?#]/)[0];
        if (
          !h.value.startsWith("/") ||
          NOT_PAGES.some((p) => h.value.startsWith(p))
        )
          continue;
        if (available[lang.code].has(target))
          h.value = `/${lang.dir}${h.value}`;
      }
      for (const s of findAll(
        doc,
        (n) => n.tagName === "script" && attr(n, "src"),
      )) {
        const src = attr(s, "src");
        if (src.value === "/assets/hero-app.js")
          src.value = `/assets/hero-app.${lang.dir}.js`;
      }
    }
    // A shared app origin must not require inline JavaScript on public pages.
    let localeScript = "";
    if (lang.dir) {
      const code = `window.__t=${JSON.stringify(t)};window.__lp="/${lang.dir}";window.__has=${JSON.stringify([...available[lang.code]])};`;
      const hash = createHash("sha256").update(code).digest("hex").slice(0, 20);
      const asset = `assets/locale-${hash}.js`;
      fs.writeFileSync(path.join(OUT, asset), code);
      localeScript = `<script src="/${asset}"></script>`;
    }
    const links = linksFor(url);
    const extra = [
      '<link rel="stylesheet" href="/assets/locale.css">',
      ...Object.entries(links).map(
        ([code, href]) =>
          `<link rel="alternate" hreflang="${code}" href="${href}">`,
      ),
      localeScript,
    ].join("");
    head.childNodes.push(...parseFragment(extra).childNodes);
    const foot = findAll(doc, (n) => {
      const c = attr(n, "class")?.value ?? "";
      return n.tagName === "footer" && /\b(foot|cf)\b/.test(c);
    })[0];
    if (foot) {
      const target = findAll(foot, (n) =>
        /\bwm\b/.test(attr(n, "class")?.value ?? ""),
      )[0];
      const { trigger, menu } = langMenu(links, lang, menuLabels[lang.code]);
      const children = foot.childNodes;
      children.splice(
        target ? children.indexOf(target) : children.length,
        0,
        ...parseFragment(trigger).childNodes,
      );
      // Keep the fixed list outside the card and footer's clipping boundaries.
      const body = findAll(doc, (n) => n.tagName === "body")[0];
      body.childNodes.push(...parseFragment(menu).childNodes);
    }
    const file = path.join(OUT, lang.dir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, serialize(doc));
  };

  for (const rel of pages)
    finish(
      LANGS[0],
      rel,
      parse(fs.readFileSync(path.join(SRC, rel), "utf8")),
      {},
    );
  for (const lang of OTHER)
    for (const [rel, { doc, t }] of Object.entries(built[lang.code]))
      finish(lang, rel, doc, t);

  // Which pages exist in which language; the Worker reads this to send visitors
  // to their language.
  fs.writeFileSync(
    path.join(OUT, "_langs.json"),
    JSON.stringify(
      Object.fromEntries(OTHER.map((l) => [l.dir, [...available[l.code]]])),
    ),
  );

  for (const lang of OTHER) {
    const n = available[lang.code].size,
      m = report[lang.code].size;
    console.log(
      `${lang.code.padEnd(8)} ${n}/${pages.length} pages${m ? `, ${m} pieces to translate` : ""}`,
    );
  }
}

await build();
