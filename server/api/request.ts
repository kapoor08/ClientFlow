import "server-only";
import { DomainError } from "@/server/domain-errors";
import type { z } from "zod";

/** Parse only the transport here; each route's schema still validates fields.
 * Preserve Request.json's platform return type during this shared-boundary
 * migration; callers must not treat parsing as field validation.
 */
export function readJsonBody<T extends z.ZodType>(
  request: Request,
  schema: T,
  maxBytes?: number,
): Promise<z.output<T>>;
export function readJsonBody(
  request: Request,
  schema?: undefined,
  maxBytes?: number,
): ReturnType<Request["json"]>;
export async function readJsonBody(
  request: Request,
  schema?: z.ZodType,
  maxBytes?: number,
): ReturnType<Request["json"]> {
  let body: unknown;
  try {
    body =
      maxBytes === undefined
        ? await request.json()
        : JSON.parse(await readBoundedText(request, maxBytes));
  } catch (error) {
    // Scope syntax mapping to request decoding. An unrelated SyntaxError in a
    // service is a real server failure, not a malformed client request.
    if (error instanceof SyntaxError)
      throw new DomainError("Invalid JSON body.", 400, "INVALID_JSON");
    throw error;
  }
  if (body === null || typeof body !== "object" || Array.isArray(body))
    throw DomainError.validation("Request body must be a JSON object.");
  return schema ? schema.parse(body) : body;
}

/** Count bytes from the stream; Content-Length is only an early rejection hint. */
export async function readBoundedText(request: Request, maxBytes: number): Promise<string> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1)
    throw new Error("Invalid request byte limit.");
  const tooLarge = () =>
    new DomainError(`Request body must be ${maxBytes} bytes or fewer.`, 413, "REQUEST_TOO_LARGE");
  const declared = request.headers.get("content-length");
  if (declared && /^\d+$/.test(declared) && Number(declared) > maxBytes) {
    await request.body?.cancel().catch(() => {});
    throw tooLarge();
  }
  if (!request.body) return "";
  const reader = request.body.getReader();
  const bytes = new Uint8Array(maxBytes);
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (total + value.byteLength > maxBytes) {
        await reader.cancel().catch(() => {});
        throw tooLarge();
      }
      bytes.set(value, total);
      total += value.byteLength;
    }
    return new TextDecoder().decode(bytes.subarray(0, total));
  } finally {
    reader.releaseLock();
  }
}
