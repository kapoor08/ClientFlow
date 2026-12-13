# Browser request cancellation (CF-070)

## HTTP and queries

`http(url, options)` accepts `signal?: AbortSignal` through its exported `HttpOptions`. The same signal reaches `workspaceFetch`, preserving the immutable document workspace header. Cancellation is checked before dispatch, after receiving the response and after JSON decoding. Body-reader abort errors are rethrown, including when no explicit caller signal was supplied. They cannot become an empty success or an `HttpError`.

Existing JSON/mutation bodies, 204 responses and non-success `HttpError` behavior remain intact. Native fetch normally stops promptly on abort. A transport that ignores cancellation may stay pending until it responds, but the wrapper rejects its late result. TanStack independently fences canceled results.

Repository reads accept an optional final request argument:

```ts
listTasks(filters, { signal });
listFiles(projectId, { signal });
listComments(taskId, { cursor }, { signal });
fetchNotifications({ signal });
```

Current core read hooks and direct component/page network-query callbacks forward the TanStack query context's signal. `useCursorQuery` supplies `(cursor, signal)` to its callback. In-memory search history has no network transport. Query-key changes, explicit cancellation, last-observer removal and registered-client retirement can now stop fetches as well as retire results.

CF-061's distinct authenticated clients remain the cache boundary. Signals do not authorize requests or replace server tenant/session checks. Workspace changes retain the transition/full-document navigation protocol. Server Components, Server Actions, streams and arbitrary non-query mutations retain their existing lifecycle contracts; cancellation is not automatically applied to every application operation.

## Upload limits and controls

`runUpload(operation, options)` supplies a managed signal and races the workflow against cancellation. The default and maximum deadline is **120,000 ms**, covering signing, content transfer and finalization through the upload hooks. Callers may choose a shorter positive `timeoutMs`; invalid, non-finite or longer deadlines are rejected before work starts.

Project-file and task-attachment mutation inputs accept optional `signal`/`timeoutMs`. Legacy-named `uploadToCloudinary(file, params, options)` functions also accept those options for direct content calls. Bytes still go only to validated workspace endpoints. Nested content calls have an upper bound while the enclosing workflow retains the total deadline.

Each phase forwards/checks its signal before proceeding. Late content cannot initiate finalization after cancellation. Caller cancellation or timeout settles promptly even when transport ignores abort. Timeout feedback is “Upload timed out. Try again.”; cancellation is treated separately from upload failure.

| Surface          | Lifetime and cancel action                                                                                                                                                                                                              |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Project uploader | Keyed by project. Unmount/project change aborts the batch and prevents remaining files from starting. “Cancel uploads” stops active/remaining work; a later selection gets a fresh signal. Completion timers retire with the component. |
| Task attachments | Owned by keyed task history. Hook cleanup and “Cancel attachment upload” abort work. Caller signals combine with the component lifetime.                                                                                                |
| Logo uploader    | Signing/content share one workflow. Unmount, transition and “Cancel logo upload” stop it; a late response cannot publish a new local logo. Saving branding remains a separate action.                                                   |

Managed workflows register with the transition cleanup registry and abort synchronously before session/workspace cookie changes. Work requested from a retired component or blocked transition receives an aborted signal and cannot start a new phase.

## Commits and cleanup

Canceling a browser request does **not** undo a server commit or guarantee that the server/provider stopped already accepted work. A canceled finalization response may correspond to a committed file. Refresh the authorized list to establish current state; cancellation does not synthesize success or roll back rows.

Known project intents receive best-effort cancellation on failure/manual cancellation while the document is not in a blocked transition. Cleanup uses an independent five-second bound and never delays the original outcome. Blocked transitions initiate no new cleanup requests. Unknown/unfinished intents retain existing server expiry/cleanup. Server finalization/cancellation rules decide whether an intent is cancelable. No automatic replay of uncertain finalization is added.

## Verification

- `http-cancellation.test.ts`: all 25 repository read paths, pre-abort, ignored late success, decoding cancellation and HTTP compatibility.
- `query-cancellation.test.tsx`: actual hooks/repositories on unmount, explicit cancellation/refetch, filter changes and cursor changes. An added `query-scope.test.tsx` case resolves an old HTTP response after the new authenticated identity's response.
- `upload-request.test.ts`: caller/transition cancellation, default/short deadlines, cleanup and invalid limits.
- `upload-cancellation.test.tsx`: actual project/logo components and task/project mutation hooks with controlled fetches, including signing/content/finalization races, queues, fresh selection and cleanup.
- Existing uploader, task-detail, intent-lifecycle, history, workspace-binding, SSO and sign-out suites cover related regressions; task detail exercises its cancel button.

Verification uses controlled transports/identity fixtures. It does not certify live provider abort handling, server rollback, real cookies, database writes or hosted/browser navigation end to end. No migration or dependency update is required.
