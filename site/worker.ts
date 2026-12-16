// The website (1letterbox.com): serves the static pages in site/public, keeps
// them out of search results while their content is a draft, and sends the
// login button to the running app's GitHub login, takes the contact form, and
// opens Stripe Checkout for the Standard plan. Visitors are sent to the page in
// their language (see lang.ts).
// See docs/05_development/00_test_plan.md「2-1. 版の分け方」.

import { handleCheckout, handleSession, type CheckoutEnv } from "./checkout";
import { handleContact, type ContactEnv } from "./contact";
import { dirOfPath, languageRedirect } from "./lang";

type SiteEnv = ContactEnv &
  CheckoutEnv & {
    readonly ASSETS: Fetcher;
    /** Origin of the running app, such as https://app.example.com. Empty until set at deploy. */
    readonly APP_ORIGIN: string;
    readonly HOSTED_APP_ORIGIN?: string;
  };

/** Path the login buttons point to; the Worker forwards it to the app. */
const LOGIN_PATH = "/go/login";
/** Where the contact form posts. */
const CONTACT_PATH = "/api/contact";
/** Where the plan screen asks for a Stripe Checkout page, and the done page reads it back. */
const CHECKOUT_PATH = "/api/checkout";
const CHECKOUT_SESSION_PATH = "/api/checkout/session";

export function hostedRedirect(url: URL, origin?: string) {
  if (origin) {
    const app = new URL(origin);
    if (app.protocol !== "https:" || app.origin !== origin)
      return new Response(null, { status: 503 });
    // The app owns the canonical paths. Never redirect them to themselves.
    if (
      app.origin === url.origin &&
      ["/login", "/signup"].includes(url.pathname)
    )
      return new Response(null, { status: 404 });
    const dir = dirOfPath(url.pathname);
    const path = dir ? url.pathname.slice(dir.length + 1) : url.pathname;
    if (path === LOGIN_PATH || /^\/login(\/|$)/.test(path))
      return Response.redirect(app.origin + "/login", 303);
    if (/^\/signup(\/|$)/.test(path))
      return Response.redirect(app.origin + "/signup", 303);
    if (path === CHECKOUT_PATH || path === CHECKOUT_SESSION_PATH)
      return new Response(null, { status: 404 });
  }
  return null;
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    const redirect = hostedRedirect(url, env.HOSTED_APP_ORIGIN);
    if (redirect) return redirect;
    if (url.pathname === LOGIN_PATH) {
      if (!env.APP_ORIGIN.startsWith("https://")) {
        return Response.redirect(new URL("/login/", url).toString(), 302);
      }
      const target = new URL("/auth/github/login", env.APP_ORIGIN);
      target.searchParams.set("return", "/");
      return Response.redirect(target.toString(), 302);
    }
    if (url.pathname === CONTACT_PATH) return handleContact(request, env);
    if (url.pathname === CHECKOUT_PATH) return handleCheckout(request, env);
    if (url.pathname === CHECKOUT_SESSION_PATH)
      return handleSession(request, env);
    const toLanguage = await languageRedirect(request, env.ASSETS);
    if (toLanguage) return toLanguage;
    let asset = await env.ASSETS.fetch(request);
    // A missing page in a language folder gets that language's 404 page.
    const dir = dirOfPath(url.pathname);
    if (asset.status === 404 && dir) {
      const page = await env.ASSETS.fetch(new URL(`/${dir}/404.html`, url));
      if (page.ok)
        asset = new Response(page.body, { status: 404, headers: page.headers });
    }
    const headers = new Headers(asset.headers);
    // Draft content (prices, terms) must not show up in search results.
    headers.set("X-Robots-Tag", "noindex, nofollow");
    // A Japanese page may send the visitor elsewhere by language.
    if (!dirOfPath(url.pathname))
      headers.append("Vary", "Accept-Language, Cookie");
    return new Response(asset.body, {
      status: asset.status,
      statusText: asset.statusText,
      headers,
    });
  },
} satisfies ExportedHandler<SiteEnv>;
