import { WORKSPACE_HEADER, WORKSPACE_META } from "@/config/workspace";

// A document owns one immutable workspace. Switching workspaces requires a new document.
let documentWorkspace: string | undefined;
export function getDocumentWorkspaceId(): string | undefined {
  if (documentWorkspace !== undefined) return documentWorkspace;
  if (typeof document === "undefined") return undefined;
  const value = document.querySelector<HTMLMetaElement>(`meta[name="${WORKSPACE_META}"]`)?.content;
  if (value) documentWorkspace = value;
  return documentWorkspace;
}
export function isWorkspaceApi(url: URL) {
  return (
    url.pathname.startsWith("/api/") &&
    !/^\/api\/(?:admin|auth|v1|cron|org\/switch|subscribe|status|uptime|public|contact|openapi\.json)(?:\/|$)/.test(
      url.pathname,
    )
  );
}
export function workspaceFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const origin = typeof window === "undefined" ? "http://localhost" : window.location.origin;
  const url = new URL(input instanceof Request ? input.url : input.toString(), origin);
  const id = getDocumentWorkspaceId();
  if (!id || url.origin !== origin || !isWorkspaceApi(url)) return fetch(input, init);
  const headers = new Headers(input instanceof Request ? input.headers : undefined);
  new Headers(init?.headers).forEach((value, key) => headers.set(key, value));
  // Never let a call site replace the document's binding with a mutable target.
  headers.set(WORKSPACE_HEADER, id);
  return fetch(input, { ...init, headers });
}
/** Native GET transports (EventSource/OAuth navigation) cannot set custom headers. */
export function workspaceUrl(input: string): string {
  const origin = typeof window === "undefined" ? "http://localhost" : window.location.origin;
  const url = new URL(input, origin);
  const id = getDocumentWorkspaceId();
  if (!id || url.origin !== origin || !isWorkspaceApi(url)) return input;
  url.searchParams.set("_workspace", id);
  return url.href;
}
export function bindWorkspaceAction<A extends unknown[], R>(
  action: (...args: [...A, string?]) => Promise<R>,
): (...args: A) => Promise<R> {
  return (...args) => action(...args, getDocumentWorkspaceId());
}
