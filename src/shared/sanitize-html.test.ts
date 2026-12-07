import { describe, expect, it } from "vitest";
import { sanitizeMailHtml } from "./sanitize-html";

function bodyOf(doc: string): string {
  const start = doc.indexOf("<body>");
  const end = doc.lastIndexOf("</body>");
  return start === -1 || end === -1 ? doc : doc.slice(start + 6, end);
}

describe("sanitizeMailHtml (SEC09)", () => {
  it("strips dangerous containers, void tags, comments, event handlers, and unsafe URLs while keeping safe inline styles", () => {
    const dirty = [
      "<!-- hidden comment -->",
      '<meta http-equiv="refresh" content="0;url=https://evil.example">',
      '<link rel="stylesheet" href="https://evil.example/x.css">',
      "<script>alert('xss')</script>",
      "<style>body{background:url(https://evil.example/track)}</style>",
      '<iframe src="https://evil.example"></iframe>',
      "<svg><onload>evil</onload></svg>",
      '<form action="https://evil.example"><input name="pw"><button>Go</button></form>',
      '<p onclick="alert(1)" style="color:red; position:fixed; z-index:9999; background-image:url(https://evil.example/t.png); width:expression(alert(1))">Hello &amp; <strong>world</strong></p>',
      '<table width="600" bgcolor="#ffffff" cellpadding="8" align="center"><tr><td valign="top" style="padding:12px;border-radius:6px;background-color:#f8f9fa">Card</td></tr></table>',
      '<a href="javascript:alert(1)">bad-js</a>',
      '<a href="&#x6a;avascript:alert(1)">bad-entity</a>',
      '<a href="data:text/html,<script>alert(1)</script>">bad-data</a>',
      '<a href="https://github.com/org/repo?a=1&amp;b=2" style="color:#ffffff;background-color:#1a73e8;display:inline-block;padding:8px 16px">safe-link</a>',
    ].join("");

    const res = sanitizeMailHtml(dirty, { allowExternalImages: false });
    const body = bodyOf(res.html);

    expect(body).not.toContain("<script");
    expect(body).not.toContain("alert(");
    expect(body).not.toContain("<style");
    expect(body).not.toContain("<iframe");
    expect(body).not.toContain("<svg");
    expect(body).not.toContain("<form");
    expect(body).not.toContain("<meta");
    expect(body).not.toContain("<link");
    expect(body).not.toContain("onclick");
    expect(body).not.toContain("javascript:");
    expect(body).not.toContain("data:");
    expect(body).not.toContain("hidden comment");
    expect(body).not.toContain("position:");
    expect(body).not.toContain("z-index");
    expect(body).not.toContain("background-image");
    expect(body).not.toContain("expression(");
    expect(body).not.toContain("evil.example");

    expect(body).toContain(
      '<p style="color:red">Hello &amp; <strong>world</strong></p>',
    );
    expect(body).toContain(
      '<table align="center" bgcolor="#ffffff" width="600" cellpadding="8">',
    );
    expect(body).toContain(
      '<td style="padding:12px;border-radius:6px;background-color:#f8f9fa" valign="top">Card</td>',
    );
    expect(body).toContain("<a>bad-js</a>");
    expect(body).toContain("<a>bad-entity</a>");
    expect(body).toContain(
      '<a href="https://github.com/org/repo?a=1&amp;b=2" target="_blank" rel="noopener noreferrer" style="color:#ffffff;background-color:#1a73e8;display:inline-block;padding:8px 16px">safe-link</a>',
    );
    expect(res.has_blocked_images).toBe(false);
  });

  it("blocks external images by default and allows them only when opted in", () => {
    const raw =
      '<p>Hi</p><img src="https://cdn.example/logo.png" alt="Logo" width="120" onerror="alert(1)"><img src="data:image/png;base64,AAAA" alt="Data">';

    const blocked = sanitizeMailHtml(raw, { allowExternalImages: false });
    expect(blocked.has_blocked_images).toBe(true);
    expect(bodyOf(blocked.html)).not.toContain("<img");
    expect(bodyOf(blocked.html)).toContain("<span>[Logo]</span>");
    expect(blocked.html).toContain(
      "content=\"default-src 'none'; style-src 'unsafe-inline'\"",
    );

    const allowed = sanitizeMailHtml(raw, { allowExternalImages: true });
    expect(allowed.has_blocked_images).toBe(false);
    expect(bodyOf(allowed.html)).toContain(
      '<img src="https://cdn.example/logo.png" alt="Logo" width="120">',
    );
    expect(bodyOf(allowed.html)).not.toContain("data:image");
    expect(bodyOf(allowed.html)).not.toContain("onerror");
    expect(allowed.html).toContain("img-src https: http:");
  });

  it("handles nested split tags and out-of-range numeric entities safely", () => {
    const raw =
      "<scr<script></script>ipt>alert(1)</script><p>&#999999999;&#x110000;safe &amp;lt;tag&amp;gt;</p>";
    const res = sanitizeMailHtml(raw, { allowExternalImages: false });
    const body = bodyOf(res.html);

    expect(body).not.toContain("<script");
    expect(body).toContain("<p>safe &amp;lt;tag&amp;gt;</p>");

    const math = sanitizeMailHtml('<p>5 < 10 and "ok"</p>', {
      allowExternalImages: false,
    });
    expect(bodyOf(math.html)).toBe("<p>5 &lt; 10 and &quot;ok&quot;</p>");
  });

  it("decodes common HTML named entities without corrupting URL query parameters", () => {
    const raw = [
      "<p>&copy; 2026 Google LLC &mdash; &lsquo;Hi&rsquo; &yen;500 Caf&eacute; &Eacute;t&eacute;</p>",
      "<td>&nbsp;&nbsp;&nbsp;&zwnj;</td>",
      '<a href="https://example.com/view?a=1&copy=2&amp;b=3">Link</a>',
      '<div style="display:none;visibility:hidden">preheader</div>',
    ].join("");

    const res = sanitizeMailHtml(raw, { allowExternalImages: false });
    const body = bodyOf(res.html);

    expect(body).not.toContain("&amp;copy;");
    expect(body).not.toContain("&amp;nbsp;");
    expect(body).not.toContain("&amp;mdash;");
    expect(body).not.toContain("&amp;zwnj;");
    expect(body).toContain(
      "<p>\u00a9 2026 Google LLC \u2014 \u2018Hi\u2019 \u00a5500 Caf\u00e9 \u00c9t\u00e9</p>",
    );
    expect(body).toContain("<td>\u00a0\u00a0\u00a0\u200c</td>");
    expect(body).toContain(
      'href="https://example.com/view?a=1&amp;copy=2&amp;b=3"',
    );
    expect(body).toContain(
      '<div style="display:none;visibility:hidden">preheader</div>',
    );
  });
});
