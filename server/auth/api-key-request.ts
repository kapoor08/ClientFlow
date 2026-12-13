import "server-only";
import { validateApiKey, markApiKeyUsed } from "./api-key-auth";
import { assertOrganizationApiAccess } from "./organization-api-access";
import { ApiKeyRequestError } from "./api-access-errors";
import { apiKeyRatelimit, incrementApiKeyMonthlyUsage } from "@/server/rate-limit";
import { recordApiKeyRateLimit } from "@/server/api/v1-rate-limit";

/** Shared by all API-key entry points. No session, selected-org cookie or billing-recovery bypass. */
export async function authenticateApiKeyRequest(request: Request) {
  const key = request.headers.get("x-api-key");
  if (!key) throw new ApiKeyRequestError("Missing X-API-Key header.", 401);
  const result = await validateApiKey(key);
  if (!result) throw new ApiKeyRequestError("Invalid or expired API key.", 401);
  await assertOrganizationApiAccess(result.organizationId, request.headers);
  const quota = await apiKeyRatelimit.limit(result.keyId);
  recordApiKeyRateLimit(request, quota);
  if (!quota.success)
    throw new ApiKeyRequestError(
      "Rate limit exceeded for this API key. Try again in a few seconds.",
      429,
      quota,
    );
  void markApiKeyUsed(result).catch(() => {});
  void incrementApiKeyMonthlyUsage(result.keyId).catch(() => {});
  return result;
}
