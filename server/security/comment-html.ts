import "server-only";

import sanitizeHtml from "sanitize-html";
import {
  TASK_RICH_TEXT_TAGS,
  TASK_RICH_TEXT_DROP_CONTENT,
  TASK_RICH_TEXT_LINK_SCHEMES,
  TASK_RICH_TEXT_MAX_DEPTH,
} from "@/config/task-rich-text";

/** The HTML subset supported by task comments, including Tiptap mentions. */
export function sanitizeCommentHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: TASK_RICH_TEXT_TAGS,
    allowedAttributes: {
      a: ["href", "title", "target", "rel"],
      ol: ["start"],
      span: ["class", "data-type", "data-id", "data-label"],
    },
    allowedClasses: { span: ["mention"] },
    allowedSchemes: TASK_RICH_TEXT_LINK_SCHEMES,
    allowProtocolRelative: false,
    // Drop embedded/raw-text content entirely, including legacy payloads.
    nonTextTags: TASK_RICH_TEXT_DROP_CONTENT,
    nestingLimit: TASK_RICH_TEXT_MAX_DEPTH,
    transformTags: {
      a: sanitizeHtml.simpleTransform("a", {
        target: "_blank",
        rel: "noopener noreferrer nofollow",
      }),
      span: (_tagName, attributes) => ({
        tagName: "span",
        attribs: attributes.class?.split(/\s+/).includes("mention")
          ? {
              class: "mention",
              "data-type": "mention",
              ...(attributes["data-id"] ? { "data-id": attributes["data-id"] } : {}),
              ...(attributes["data-label"] ? { "data-label": attributes["data-label"] } : {}),
            }
          : {},
      }),
    },
  });
}
