import { describe, expect, it } from "vitest";
import { sanitizeMailHtml } from "./sanitize-html";

function bodyOf(doc: string): string {
  const start = doc.indexOf("<body>");
  const end = doc.lastIndexOf("</body>");
  return start === -1 || end === -1 ? doc : doc.slice(start + 6, end);
}

describe("sanitizeMailHtml (SEC09)", () => {
  it("strips dangerous containers, void tags, comments, event handlers, and unsafe URLs", () => {
    const dirty = [
      "<!-- hidden comment -->",
      '<meta http-equiv="refresh" content="0;url=https://evil.example">',
      '<link rel="stylesheet" href="https://evil.example/x.css">',
      "<script>alert('xss')</script>",
      "<style>body{background:url(https://evil.example/track)}</style>",
      '<iframe src="https://evil.example"></iframe>',
      "<svg><onload>evil</onload></svg>",
      '<form action="https://evil.example"><input name="pw"><button>Go</button></form>',
      '<p onclick="alert(1)" style="color:red">Hello &amp; <strong>world</strong></p>',
      '<a href="javascript:alert(1)">bad-js</a>',
      '<a href="&#x6a;avascript:alert(1)">bad-entity</a>',
      '<a href="data:text/html,<script>alert(1)</script>">bad-data</a>',
      '<a href="https://github.com/org/repo?a=1&amp;b=2">safe-link</a>',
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

    expect(body).toContain("<p>Hello &amp; <strong>world</strong></p>");
    expect(body).toContain("<a>bad-js</a>");
    expect(body).toContain("<a>bad-entity</a>");
    expect(body).toContain(
      '<a href="https://github.com/org/repo?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">safe-link</a>',
    );
    expect(res.has_blocked_images).toBe(false);
  });

  it("blocks external images by default and allows them only when opted in", () => {
    const raw =
      '<p>Hi</p><img src="https://cdn.example/logo.png" alt="Logo" onerror="alert(1)"><img src="data:image/png;base64,AAAA" alt="Data">';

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
      '<img src="https://cdn.example/logo.png" alt="Logo">',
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
});
