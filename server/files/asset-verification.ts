import "server-only";
import { UploadIntentError, UploadVerificationError } from "./errors";

export const RESOURCE_TYPES = ["image", "video", "raw"] as const;
export type ResourceType = (typeof RESOURCE_TYPES)[number];
export function isResourceType(value: unknown): value is ResourceType {
  return RESOURCE_TYPES.includes(value as ResourceType);
}
export function assertProjectAssetScope(
  org: string,
  project: string,
  intent: string,
  key: string,
  resourceType: ResourceType | null,
) {
  return assertAssetScope("projects", org, project, intent, key, resourceType);
}
export function assertTaskAssetScope(
  org: string,
  task: string,
  intent: string,
  key: string,
  resourceType: ResourceType | null,
) {
  return assertAssetScope("tasks", org, task, intent, key, resourceType);
}
function assertAssetScope(
  kind: "projects" | "tasks",
  org: string,
  project: string,
  intent: string,
  key: string,
  resourceType: ResourceType | null,
) {
  if (
    !/^[a-zA-Z0-9_-]{1,256}$/.test(org) ||
    !/^[a-zA-Z0-9_-]{1,256}$/.test(project) ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(intent)
  )
    throw new UploadIntentError();
  const base = `clientflow/${org}/${kind}/${project}/${intent}`;
  const suffix = key.startsWith(base) ? key.slice(base.length) : null;
  if (
    suffix === null ||
    (resourceType === "raw"
      ? !/^\.[a-zA-Z0-9]{1,16}$/.test(suffix)
      : resourceType === null
        ? suffix !== "" && !/^\.[a-zA-Z0-9]{1,16}$/.test(suffix)
        : suffix !== "")
  )
    throw new UploadIntentError();
}

const MIME_TYPES: Record<string, string> = {
  "image:jpg": "image/jpeg",
  "image:jpeg": "image/jpeg",
  "image:png": "image/png",
  "image:gif": "image/gif",
  "image:webp": "image/webp",
  "image:avif": "image/avif",
  "image:svg": "image/svg+xml",
  "image:tif": "image/tiff",
  "image:tiff": "image/tiff",
  "image:pdf": "application/pdf",
  "image:heic": "image/heic",
  "image:bmp": "image/bmp",
  "video:mp4": "video/mp4",
  "video:webm": "video/webm",
  "video:mov": "video/quicktime",
  "video:ogv": "video/ogg",
  "video:mp3": "audio/mpeg",
  "video:wav": "audio/wav",
  "video:ogg": "audio/ogg",
  "video:m4a": "audio/mp4",
  "video:flac": "audio/flac",
};
export function verifiedAssetMetadata(
  asset: Record<string, unknown>,
  key: string,
  expected: ResourceType,
  cloud: string,
) {
  if (
    asset.public_id !== key ||
    asset.resource_type !== expected ||
    asset.type !== "upload" ||
    !Number.isSafeInteger(asset.bytes) ||
    Number(asset.bytes) < 0 ||
    Number(asset.bytes) > 2147483647 ||
    !Number.isSafeInteger(asset.version) ||
    Number(asset.version) <= 0 ||
    !/^[a-zA-Z0-9_-]+$/.test(cloud)
  )
    throw new UploadVerificationError();
  const format = asset.format;
  if (expected !== "raw" && (typeof format !== "string" || !/^[a-z0-9]{1,16}$/.test(format)))
    throw new UploadVerificationError();
  const publicPath = key.split("/").map(encodeURIComponent).join("/");
  return {
    resourceType: expected,
    storageUrl: `https://res.cloudinary.com/${cloud}/${expected}/upload/v${asset.version}/${publicPath}${expected === "raw" ? "" : `.${format}`}`,
    mimeType:
      expected === "raw"
        ? "application/octet-stream"
        : (MIME_TYPES[`${expected}:${format}`] ?? "application/octet-stream"),
    sizeBytes: asset.bytes as number,
  };
}
