import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { CommentBody } from "@/components/tasks/detail/CommentBody";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const members = [
  {
    userId: "ada",
    name: '<img src=x onerror="attack()">',
    email: "ada@example.com",
    roleName: "<script>admin</script>",
  },
];
describe("CF-068 safe task rich-text rendering", () => {
  it("preserves rich formatting, lists, escaped code and safe links", () => {
    const { container } = render(
      <CommentBody
        members={[]}
        html={
          '<h2>Plan</h2><blockquote><strong>Bold</strong><em>Italic</em></blockquote><ol start="3"><li>Next</li></ol><pre><code>&lt;script&gt;example&lt;/script&gt;</code></pre><a href="/tasks" target="_self" rel="opener">Tasks</a>'
        }
      />,
    );
    expect(screen.getByRole("heading", { name: "Plan" })).toBeInTheDocument();
    expect(container.querySelector("ol")).toHaveAttribute("start", "3");
    expect(container.querySelector("code")).toHaveTextContent("<script>example</script>");
    expect(screen.getByRole("link")).toHaveAttribute("href", "/tasks");
    expect(screen.getByRole("link")).toHaveAttribute("rel", "noopener noreferrer nofollow");
    expect(screen.getByRole("link")).toHaveAttribute("target", "_blank");
  });
  it.each([
    "<script>alert(1)</script>",
    '<img src=x onerror="attack()">',
    '<svg><a href="javascript:attack()">bad</a></svg>',
    "<math><mtext>bad</mtext></math>",
    '<iframe srcdoc="attack"></iframe>',
    '<object data="https://evil.example">bad</object>',
    '<template><img src=x onerror="attack()"></template>',
    "<style>body{display:none}</style>",
  ])("drops active/embedded content: %s", (payload) => {
    const { container } = render(
      <CommentBody members={[]} html={`<p>Before</p>${payload}<p>After</p>`} />,
    );
    expect(container.textContent).toBe("BeforeAfter");
    expect(container.querySelector("script,img,svg,math,iframe,object,template,style")).toBeNull();
  });
  it.each([
    "javascript:alert(1)",
    "java&#x73;cript:attack()",
    "java&#10;script:attack()",
    "data:text/html,attack",
    "vbscript:attack",
    "//evil.example",
    "\\\\evil.example",
    "/\\evil.example",
  ])("rejects unsafe links: %s", (href) => {
    const { container } = render(
      <CommentBody
        members={[]}
        html={`<p style="position:fixed" onclick="attack()"><a href="${href}" onfocus="attack()">Link</a></p>`}
      />,
    );
    expect(screen.getByText("Link")).not.toHaveAttribute("href");
    expect(container.querySelector("[style],[onclick],[onfocus]")).toBeNull();
  });
  it("shows profile strings as text on hover/focus, dismisses with Escape and cleans up", () => {
    vi.useFakeTimers();
    const { container, unmount } = render(
      <CommentBody
        members={members}
        html='<p><span class="mention fixed" data-id="ada" data-label="Fake" onclick="attack()">@Ada</span></p>'
      />,
    );
    const mention = container.querySelector<HTMLElement>(".mention")!;
    expect(mention.className).toBe("mention");
    fireEvent.mouseOver(mention);
    expect(screen.getByRole("tooltip")).toHaveTextContent(members[0].name);
    expect(screen.getByRole("tooltip").querySelector("img,script")).toBeNull();
    fireEvent.mouseOut(mention);
    act(() => vi.advanceTimersByTime(151));
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.focus(mention);
    fireEvent.keyDown(mention, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.focus(mention);
    fireEvent.blur(mention);
    unmount();
    act(() => vi.runOnlyPendingTimers());
    expect(document.querySelector("[data-mention-profile]")).toBeNull();
  });
  it("drops stale profiles/content when HTML or member context changes", () => {
    const { container, rerender } = render(
      <CommentBody members={members} html='<span class="mention" data-id="ada">@Ada</span>' />,
    );
    fireEvent.mouseOver(container.querySelector(".mention")!);
    rerender(<CommentBody members={[]} html="<p>Next context</p>" />);
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(container).toHaveTextContent("Next context");
    expect(container).not.toHaveTextContent("@Ada");
  });
  it("does not require browser parsing during server rendering", () => {
    expect(
      renderToString(<CommentBody members={[]} html="<script>attack()</script><p>Safe</p>" />),
    ).toBe("<div></div>");
  });
  it("bounds large and deeply nested legacy content", () => {
    const { container, rerender } = render(
      <CommentBody members={[]} html={"<p>" + "x".repeat(65_537) + "</p>"} />,
    );
    expect(container).toHaveTextContent("Comment is too large to display.");
    rerender(
      <CommentBody members={[]} html={"<span>".repeat(100) + "Deep" + "</span>".repeat(100)} />,
    );
    expect(container.querySelectorAll("span").length).toBeLessThanOrEqual(41);
  });
});
