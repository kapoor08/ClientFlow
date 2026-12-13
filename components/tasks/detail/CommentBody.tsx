import {
  createElement,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import type { MemberOption } from "./types";

import {
  TASK_RICH_TEXT_TAGS,
  TASK_RICH_TEXT_DROP_CONTENT,
  TASK_RICH_TEXT_LINK_SCHEMES,
  TASK_RICH_TEXT_MAX_DEPTH,
} from "@/config/task-rich-text";
import { MAX_COMMENT_BYTES } from "@/config/mutation-limits";
const allowed = new Set(TASK_RICH_TEXT_TAGS);
const dropContent = new Set(TASK_RICH_TEXT_DROP_CONTENT);

function safeHref(value: string | null): string | undefined {
  if (!value) return undefined;
  const href = value.replace(/[\u0000-\u0020\u007f]/g, "");
  if (href.startsWith("//") || href.includes("\\")) return undefined;
  const scheme = /^([a-z][a-z\d+.-]*):/i.exec(href)?.[1]?.toLowerCase();
  return scheme && !TASK_RICH_TEXT_LINK_SCHEMES.includes(scheme) ? undefined : href;
}

/** Parse inert markup, then construct only reviewed React elements/attributes.
 * No untrusted HTML is inserted into the live document. Server sanitization is
 * still required for writes and reads; this boundary also handles legacy data.
 */
function parseRichText(html: string): ReactNode[] {
  if (new TextEncoder().encode(html).length > MAX_COMMENT_BYTES)
    return ["Comment is too large to display."];
  // Template contents stay inert, including embedded resources, while parsing.
  const template = document.createElement("template");
  template.innerHTML = html;
  function render(node: Node, key: string, depth: number): ReactNode {
    if (depth > TASK_RICH_TEXT_MAX_DEPTH) return null;
    if (node.nodeType === 3) return node.textContent;
    if (node.nodeType !== 1) return null;
    const element = node as Element;
    const tag = element.tagName.toLowerCase();
    if (dropContent.has(tag)) return null;
    const children = Array.from(element.childNodes).map((child, index) =>
      render(child, `${key}.${index}`, depth + 1),
    );
    if (!allowed.has(tag)) return children;
    const props: Record<string, unknown> = { key };
    if (tag === "a") {
      props.href = safeHref(element.getAttribute("href"));
      props.title = element.getAttribute("title") ?? undefined;
      props.target = "_blank";
      props.rel = "noopener noreferrer nofollow";
    }
    if (tag === "ol") {
      const start = element.getAttribute("start");
      if (start && /^-?\d{1,9}$/.test(start)) props.start = Number(start);
    }
    if (tag === "span" && element.classList.contains("mention")) {
      props.className = "mention";
      props["data-id"] = element.getAttribute("data-id") ?? undefined;
      props["data-label"] = element.getAttribute("data-label") ?? undefined;
      props.tabIndex = 0;
    }
    return createElement(tag, props, ...(["br", "hr"].includes(tag) ? [] : children));
  }
  return Array.from(template.content.childNodes).map((node, index) =>
    render(node, String(index), 0),
  );
}

const subscribe = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;

export function CommentBody({
  html,
  members,
  className,
}: {
  html: string;
  members: MemberOption[];
  className?: string;
}) {
  const mounted = useSyncExternalStore(subscribe, clientSnapshot, serverSnapshot);
  const nodes = useMemo(() => (mounted ? parseRichText(html) : null), [mounted, html]);
  const [profile, setProfile] = useState<{
    name: string;
    email: string;
    role: string;
    top: number;
    left: number;
    html: string;
    members: MemberOption[];
  } | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function cancelClose() {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = null;
  }
  function scheduleClose() {
    cancelClose();
    closeTimer.current = setTimeout(() => setProfile(null), 150);
  }
  useEffect(() => cancelClose, [html, members]);
  function show(target: EventTarget | null) {
    const mention = target instanceof Element ? target.closest<HTMLElement>(".mention") : null;
    if (!mention) return;
    cancelClose();
    const member = members.find((entry) => entry.userId === mention.dataset.id);
    const rect = mention.getBoundingClientRect();
    setProfile({
      name: member?.name ?? mention.dataset.label ?? mention.textContent?.replace(/^@/, "") ?? "",
      email: member?.email ?? "",
      role: member?.roleName ?? "",
      top: rect.top - 8,
      left: rect.left,
      html,
      members,
    });
  }
  return (
    <>
      <div
        className={className}
        onMouseOver={(event) => show(event.target)}
        onMouseOut={scheduleClose}
        onFocus={(event) => show(event.target)}
        onBlur={scheduleClose}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            cancelClose();
            setProfile(null);
          }
        }}
      >
        {nodes}
      </div>
      {profile &&
        profile.html === html &&
        profile.members === members &&
        createPortal(
          <div
            data-mention-profile=""
            role="tooltip"
            onMouseEnter={cancelClose}
            onMouseLeave={scheduleClose}
            className="border-border bg-card text-foreground fixed z-[99999] w-56 -translate-y-full overflow-hidden rounded-xl border p-3 shadow-lg"
            style={{ top: profile.top, left: profile.left }}
          >
            <div className="flex items-center gap-3">
              <div className="bg-primary/10 text-primary flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold">
                {profile.name.charAt(0).toUpperCase()}
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{profile.name}</p>
                {profile.email && (
                  <p className="text-muted-foreground truncate text-[11px]">{profile.email}</p>
                )}
                {profile.role && (
                  <span className="bg-secondary mt-1 inline-block rounded-full px-2 py-0.5 text-[10px]">
                    {profile.role}
                  </span>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
