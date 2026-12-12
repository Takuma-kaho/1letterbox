// The website (1letterbox.com): serves the static pages in site/public, keeps
// them out of search results while their content is a draft, and sends the
// login button to the running app's GitHub login, and takes the contact form.
// See docs/05_development/00_test_plan.md「2-1. 版の分け方」.

import { handleContact, type ContactEnv } from "./contact";

type SiteEnv = ContactEnv & {
  readonly ASSETS: Fetcher;
  /** Origin of the running app, such as https://app.example.com. Empty until set at deploy. */
  readonly APP_ORIGIN: string;
};

/** Path the login buttons point to; the Worker forwards it to the app. */
const LOGIN_PATH = "/go/login";
/** Where the contact form posts. */
const CONTACT_PATH = "/api/contact";

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === LOGIN_PATH) {
      if (!env.APP_ORIGIN.startsWith("https://")) {
        return Response.redirect(new URL("/login/", url).toString(), 302);
      }
      const target = new URL("/auth/github/login", env.APP_ORIGIN);
      target.searchParams.set("return", "/");
      return Response.redirect(target.toString(), 302);
    }
    if (url.pathname === CONTACT_PATH) return handleContact(request, env);
    const asset = await env.ASSETS.fetch(request);
    const headers = new Headers(asset.headers);
    // Draft content (prices, terms) must not show up in search results.
    headers.set("X-Robots-Tag", "noindex, nofollow");
    return new Response(asset.body, {
      status: asset.status,
      statusText: asset.statusText,
      headers,
    });
  },
} satisfies ExportedHandler<SiteEnv>;
