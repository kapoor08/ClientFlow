import "server-only";
import { ApiError } from "@/server/api/helpers";
import {
  PROJECT_UPLOAD_MAX_BYTES,
  LOGO_UPLOAD_MAX_BYTES,
  PROJECT_UPLOAD_MIME_EXTENSIONS,
} from "@/config/upload-policy";
export function declaredUploadPolicy(
  fileName: string,
  mime: string | null,
  size?: number,
  logo = false,
) {
  const extension = fileName.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  const normalized =
    mime === "image/jpg"
      ? "image/jpeg"
      : mime === "application/octet-stream"
        ? undefined
        : mime?.toLowerCase();
  const mimeType =
    normalized ||
    Object.keys(PROJECT_UPLOAD_MIME_EXTENSIONS).find((k) =>
      PROJECT_UPLOAD_MIME_EXTENSIONS[k].includes(extension ?? ""),
    );
  if (
    !extension ||
    !mimeType ||
    !PROJECT_UPLOAD_MIME_EXTENSIONS[mimeType]?.includes(extension) ||
    fileName.length > 255 ||
    !fileName.trim() ||
    (logo && !mimeType.startsWith("image/"))
  )
    throw new ApiError("Unsupported file type or extension.", 415, "UPLOAD_TYPE_UNSUPPORTED");
  const maxBytes = logo ? LOGO_UPLOAD_MAX_BYTES : PROJECT_UPLOAD_MAX_BYTES;
  if (size !== undefined && (!Number.isSafeInteger(size) || size <= 0 || size > maxBytes))
    throw new ApiError(
      "File exceeds the upload size limit or is empty.",
      413,
      "UPLOAD_SIZE_EXCEEDED",
    );
  return {
    mimeType,
    maxBytes,
    resourceType: mimeType.startsWith("image/")
      ? ("image" as const)
      : mimeType.startsWith("video/") || mimeType.startsWith("audio/")
        ? ("video" as const)
        : ("raw" as const),
  };
}
export function validateUploadBytes(bytes: Buffer, mime: string) {
  const start = bytes.subarray(0, 512),
    ascii = start.toString("latin1");
  const has = (hex: string) => start.subarray(0, hex.length / 2).equals(Buffer.from(hex, "hex"));
  let valid = false;
  if (mime === "image/png") valid = has("89504e470d0a1a0a");
  else if (mime === "image/jpeg") valid = has("ffd8ff");
  else if (mime === "image/gif") valid = /^GIF8[79]a/.test(ascii);
  else if (mime === "image/webp") valid = ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP";
  else if (mime === "application/pdf") valid = ascii.startsWith("%PDF-");
  else if (mime === "video/mp4") valid = ascii.slice(4, 8) === "ftyp";
  else if (mime === "video/webm") valid = has("1a45dfa3") && ascii.toLowerCase().includes("webm");
  else if (mime === "audio/mpeg")
    valid = ascii.startsWith("ID3") || (start[0] === 255 && (start[1] & 224) === 224);
  else if (mime === "audio/wav") valid = ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WAVE";
  else if (mime === "audio/ogg") valid = ascii.startsWith("OggS");
  else if (mime === "audio/flac") valid = ascii.startsWith("fLaC");
  else if (
    ["application/msword", "application/vnd.ms-excel", "application/vnd.ms-powerpoint"].includes(
      mime,
    )
  )
    valid = has("d0cf11e0a1b11ae1");
  else if (mime === "application/zip" || mime.includes("openxmlformats")) {
    valid = has("504b0304") || has("504b0506");
    // Office packages must identify their expected container; no decompression.
    if (mime.includes("openxmlformats"))
      valid =
        valid &&
        bytes.includes(Buffer.from("[Content_Types].xml")) &&
        bytes.includes(
          Buffer.from(
            mime.includes("wordprocessing")
              ? "word/"
              : mime.includes("spreadsheet")
                ? "xl/"
                : "ppt/",
          ),
        );
  } else if (mime === "text/plain" || mime === "text/csv") {
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      valid =
        !text.includes("\0") &&
        !/^\s*<(?:!doctype|html|svg|script|iframe)/i.test(text) &&
        !has("4d5a") &&
        !has("7f454c46");
    } catch {
      valid = false;
    }
  }
  if (!valid)
    throw new ApiError(
      "File contents do not match an allowed type.",
      415,
      "UPLOAD_TYPE_UNSUPPORTED",
    );
}
export async function readBoundedUpload(request: Request, maxBytes: number) {
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxBytes))
    throw new ApiError("File exceeds the upload size limit.", 413, "UPLOAD_SIZE_EXCEEDED");
  if (!request.body) throw new ApiError("An upload body is required.", 400);
  const reader = request.body.getReader(),
    chunks: Uint8Array[] = [];
  let size = 0;
  const deadline = Date.now() + 30000;
  try {
    while (true) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const next = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new ApiError("Upload body timed out.", 408)),
            Math.max(1, deadline - Date.now()),
          );
        }),
      ]).finally(() => clearTimeout(timer));
      if (next.done) break;
      size += next.value.byteLength;
      if (size > maxBytes)
        throw new ApiError("File exceeds the upload size limit.", 413, "UPLOAD_SIZE_EXCEEDED");
      chunks.push(next.value);
    }
    if (!size) throw new ApiError("Empty files are not supported.", 400);
    return Buffer.concat(chunks, size);
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}
