import { describe, expect, it } from "vitest";
import { sanitizeCommentHtml } from "@/server/security/comment-html";

describe("task comment HTML policy", () => {
  it("preserves supported rich text and escaped code", () => {
    const html =
      "<h2>Plan</h2><p><strong>Bold</strong> <em>italic</em> <s>old</s><br /></p>" +
      '<blockquote><p>Quote</p></blockquote><ol start="3"><li>Next</li></ol>' +
      "<ul><li>Item</li></ul><pre><code>&lt;script&gt;example&lt;/script&gt;</code></pre>";
    expect(sanitizeCommentHtml(html)).toBe(html);
  });

  it("preserves mention identity/label but excludes styling and event handlers", () => {
    const clean = sanitizeCommentHtml(
      '<span class="mention fixed" data-type="mention" ' +
        'data-id="member-1" data-label="Ada &amp; Bob" style="position:fixed" onclick="alert(1)">@Ada</span>',
    );
    expect(clean).toBe(
      '<span class="mention" data-type="mention" data-id="member-1" ' +
        'data-label="Ada &amp; Bob">@Ada</span>',
    );
    expect(sanitizeCommentHtml('<span data-id="fake" class="fixed">Text</span>')).toBe(
      "<span>Text</span>",
    );
  });

  it.each([
    "<script>alert(1)</script>",
    '<img src=x onerror="alert(1)">',
    '<svg><a xlink:href="javascript:alert(1)">bad</a></svg>',
    "<math><mtext><img src=x onerror=alert(1)></mtext></math>",
    '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
    '<object data="https://attacker.example"></object>',
    "<style>body{display:none}</style>",
    "<template><img src=x onerror=alert(1)></template>",
    "<xmp><img src=x onerror=alert(1)></xmp>",
    "<textarea>&lt;img src=x onerror=alert(1)&gt;</textarea>",
  ])("removes active/embedded payload %s", (payload) => {
    expect(sanitizeCommentHtml(`<p>Before</p>${payload}<p>After</p>`)).toBe(
      "<p>Before</p><p>After</p>",
    );
  });

  it.each([
    "javascript:alert(1)",
    "jAvAsCrIpT:alert(1)",
    "java&#x73;cript:alert(1)",
    "java&#10;script:alert(1)",
    "data:text/html,attack",
    "vbscript:attack",
    "//attacker.example",
  ])("removes unsafe link destination %s", (href) => {
    const clean = sanitizeCommentHtml(`<a href="${href}" onclick="alert(1)">link</a>`);
    expect(clean).not.toContain("href=");
    expect(clean).not.toContain("onclick");
    expect(clean).toContain(">link</a>");
  });

  it.each([
    "https://example.com/path?q=1",
    "http://example.com",
    "mailto:team@example.com",
    "/projects",
  ])("preserves safe links and enforces opener isolation: %s", (href) => {
    const clean = sanitizeCommentHtml(`<a href="${href}" target="_self" rel="opener">link</a>`);
    expect(clean).toContain(`href="${href}"`);
    expect(clean).toContain('target="_blank"');
    expect(clean).toContain('rel="noopener noreferrer nofollow"');
  });

  it("normalizes malformed markup without allowing injected attributes", () => {
    const clean = sanitizeCommentHtml(
      '<p><strong>text</p><span class="mention" ' +
        'data-label="&quot; onmouseover=&quot;alert(1)">name</span>',
    );
    const container = document.createElement("div");
    container.innerHTML = clean;
    expect(container.querySelector("[onmouseover]")).toBeNull();
    expect(container.textContent).toContain("text");
    expect(sanitizeCommentHtml(clean)).toBe(clean);
  });
});
