import { workspaceFetch } from "@/core/infrastructure/workspace-fetch";
/**
 * Thin fetch wrapper used by all client-side repository functions.
 * Throws HttpError on non-2xx responses so TanStack Query catches it
 * and surfaces it through mutation/query error states.
 */

export class HttpError extends Error {
  constructor(
    public override message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export type HttpOptions = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
};

export async function http<TResponse>(url: string, options: HttpOptions = {}): Promise<TResponse> {
  const { method = "GET", body, headers = {}, signal } = options;
  signal?.throwIfAborted();

  const response = await workspaceFetch(url, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body != null ? JSON.stringify(body) : undefined,
    signal,
  });
  signal?.throwIfAborted();

  // 204 No Content - return undefined without trying to parse JSON
  if (response.status === 204) {
    return undefined as TResponse;
  }

  const data = await response.json().catch((error: unknown) => {
    signal?.throwIfAborted();
    if (
      typeof error === "object" &&
      error !== null &&
      "name" in error &&
      error.name === "AbortError"
    )
      throw error;
    return {};
  });
  signal?.throwIfAborted();

  if (!response.ok) {
    throw new HttpError(data.error ?? "An unexpected error occurred.", response.status);
  }

  return data as TResponse;
}
