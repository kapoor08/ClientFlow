# Task-detail composition (CF-068)

`components/tasks/TaskDetailSheet.tsx` owns the dialog, task identity, existing task/subtask mutations, team lookup and orchestration. Its internal modules live in `components/tasks/detail/` and inherit the sheet's client boundary. They do not create another query client or bypass server authorization.

| Module              | Responsibility                                                                                                        |
| ------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `useTaskDraft`      | One edit buffer for properties, tags and description; canonical assignee baseline, dirty comparison and discard.      |
| `TaskProperties`    | Property grid and tags, including permission-aware controls and local popover/search state.                           |
| `TaskDetailFields`  | Title editing, relative timestamps, edited labels and tag presentation.                                               |
| `TaskDetailHistory` | Existing comment/activity queries, cursor controls, comment editing/composition, pending attachments and shared feed. |
| `TaskAttachmentTab` | File-list presentation and existing upload/delete mutation controls.                                                  |
| `TaskFilePreview`   | Nested preview dialog, file-type presentation and proxy-backed text/CSV/Markdown loading.                             |
| `CommentBody`       | Restricted rich-text display and mention profiles rendered as React text.                                             |

## State and cache boundaries

The sheet's internal session is keyed by task ID. Selecting another task, closing or reopening the sheet retires its transient edit, preview and pending-comment state. Changing tabs within the same task preserves the comment draft; the editor receives the retained draft as its content.

Properties and the description editor share `useTaskDraft`. Background refreshes for the same task preserve edits. Discard reloads current task values. Save uses the existing mutation; pending UI keeps the draft visible, failures retain it for correction, and success uses the existing detail/list/activity invalidation. No new optimistic cache-write protocol is introduced.

Comment and attachment mutations retain their existing repository flow and query keys. History remains bounded by the CF-055 cursor hooks, with the existing latest-page polling behavior. Task, comment and file permission checks remain in the UI and server boundaries. Authenticated query-client identity isolation remains mandatory.

## Rich-text display

The browser renderer and server sanitizer share the vocabulary, link schemes and nesting limit from `config/task-rich-text.ts`. Browser rendering also uses the existing 64 KiB comment limit. Attribute enforcement is explicit at each boundary: only reviewed formatting, ordered-list starts, safe links and mention identity/labels survive. Event handlers, arbitrary styles/classes and embedded active content are excluded. Links use opener isolation; protocol-relative, backslash and unapproved-scheme destinations are rejected.

The browser parses markup into an inert template, then constructs allowlisted React elements. It never mounts the parsed nodes or inserts raw comment HTML into the live document. Mention profile values are ordinary React text, including unknown-member fallback labels. Profiles and close timers retire with their HTML/member context or component. Mentions support hover, keyboard focus and Escape dismissal.

Parsing waits until the client has mounted, so server rendering and initial hydration emit an empty comment container. This avoids a browser-only parser on the server; callers should account for the initial empty container if they later add server-prefetched comments. Existing server read/write sanitization remains required and keeps its prior policy. This display boundary is not a replacement for authorization or sanitization before persistence.

## Preview lifecycle and focus

Text, CSV and Markdown use the existing workspace-bound attachment proxy. Non-success HTTP responses show a generic failure rather than response diagnostics. File identity changes mount fresh preview state, abort retired requests and ignore late completions even if the transport ignores cancellation. Images and other preview categories retain their existing presentation/destinations.

The preview remains a nested dialog. Its close action has an accessible name, and closing restores focus to the connected opener. Title editing uses a native button, focuses the input and retains Enter, Escape and blur behavior. Retiring the entire task does not focus an opener that has been removed.

## Verification

- `task-detail-sheet.test.tsx` mounts the actual sheet, extracted components, dialogs, query hooks and cache with controlled repositories, editor presentation and ancillary dialogs. Its Nuqs test adapter retains URL updates. Cases exercise shared drafts, pending/failed saves, invalidation, comments, activity, attachments, read-only controls, task changes and nested focus restoration.
- `task-rich-text.test.tsx` checks formatting, unsafe markup/links, profile text, lifecycle cleanup, size/depth limits and server rendering.
- `task-file-preview.test.tsx` checks proxy calls, HTTP failures, safe text/Markdown/CSV display, direct images and retired-request races.
- Existing task controls/permissions, server comment-security and history-navigation suites cover related regressions.

These are component/unit checks with controlled transport and editor boundaries. They do not verify ProseMirror editing, live storage, database mutations or browser/server navigation end to end. No migration is required.
