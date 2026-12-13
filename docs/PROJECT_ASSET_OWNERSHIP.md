# Project asset ownership (CF-042)

Lifecycle update: CF-044 replaces provider-first project deletion with atomic metadata removal and a durable deletion receipt. See [storage lifecycle](STORAGE_LIFECYCLE.md); deletion descriptions below reflect the original CF-042 implementation.

Current transport update: CF-043 replaces browser provider signatures with bounded authenticated content endpoints and 15-minute project reservations. See [bounded uploads](BOUNDED_UPLOADS.md) for current limits, protocol and cutover requirements. Earlier implementation records below describe their original rollout.

Project file finalization accepts an upload intent ID, project ID, exact storage key and display filename. The shared schema validates this boundary in the API and service. Older clients may still submit `storageUrl`, `mimeType` and `sizeBytes`; those fields are discarded. The current browser flow sends only the four finalization fields and uses the provider upload response only to identify the uploaded public ID.

## Verification

Reservations bind the organization, project, uploader, random UUID public ID and resource type in PostgreSQL. Only alphanumeric, underscore and hyphen organization/project path components are supported. Image/video public IDs end at the UUID; raw IDs additionally retain one bounded filename extension. Exact matching rejects other tenants, other projects, other uploaders, prefix lookalikes, extra path segments and encoded traversal before provider lookup.

Finalization authenticates to the configured Cloudinary account through its Admin API and looks up only the reserved public ID/resource type with delivery type `upload`. It verifies the returned public ID, resource/delivery type, integer version and nonnegative integer byte size that fits the database column. Image/video format identifiers must be bounded alphanumeric strings. A missing reserved asset returns `UPLOAD_INTENT_UNAVAILABLE` (409); lookup failures or malformed provider evidence return sanitized `UPLOAD_VERIFICATION_UNAVAILABLE` (503, retry after five seconds). Neither outcome consumes the pending intent or file quota.

The server constructs a versioned HTTPS URL on the configured Cloudinary CDN from the verified identity, version and format. Browser URLs and provider `secure_url` fields are not copied into the row. MIME comes from a conservative format mapping; JPEG, SVG, PDF and common audio formats have their correct MIME values. Cloudinary hosts audio in the `video` resource namespace. Unknown formats and raw files use `application/octet-stream`. Original file bytes are not inspected by this change.

File metadata persists the verified resource type. The existing atomic quota/intent/outbox mechanism commits the file, audit and notifications together. Same-intent replay also checks the stored project, exact key and resource binding. Provider verification is performed through an authenticated lookup rather than trusting a browser-supplied upload receipt or signature.

## Destructive operations

Deletion first checks the authorized organization's file row and its committed upload intent. Organization, project, original uploader, intent ID, exact key, storage provider and resource type must agree. The provider resource type comes from this binding rather than the stored MIME value. Only the exact owned key is sent to `destroy`, with upload delivery type and CDN invalidation. An `ok` or `not found` acknowledgement is required before metadata removal. An unverifiable row returns `FILE_ASSET_UNVERIFIED` (409), retains metadata and makes no provider deletion call.

Abandoned-upload cleanup validates the same organization/project/UUID scope before any destructive call. It reclaims that exact key in image/video/raw namespaces, including an upload sent to a different endpoint than the reserved resource. It never enumerates or deletes a folder/prefix. Invalid legacy scope remains queued with a generic review/retry error instead of risking another asset. Committed intents remain excluded from abandoned-upload cleanup.

## Migration and deployment

Apply `0048_verified_project_assets.sql` using `npm run db:migrate` (`npm.cmd run db:migrate` on Windows), then deploy the signer, finalizer and cleanup worker together with old instances quiesced. The migration adds nullable `resource_type` columns and validated allowed-value checks to `file_upload_intents` and `project_files`. It does not guess a resource type from old MIME values, rewrite asset URLs, delete assets or backfill historical evidence.

Existing pending intents without a bound resource require a new reservation for finalization; their abandoned assets remain eligible for exact-key cleanup if scope is valid. Existing committed files without sufficient binding cannot be deleted through the application until an administrator verifies their provider identity and reconciles the stored evidence. Do not automatically populate types from MIME or URLs. Review legacy rows before production cutover:

```sql
SELECT id, organization_id, project_id, upload_intent_id, storage_key
FROM project_files
WHERE resource_type IS NULL OR upload_intent_id IS NULL;

SELECT id, organization_id, project_id, state, storage_key
FROM file_upload_intents
WHERE resource_type IS NULL;
```

Historical URLs already stored are not automatically repaired by this migration; review them against authenticated provider evidence. The configured database was checked for legacy rows during implementation. Public Cloudinary delivery remains the existing policy; private download authorization, malware inspection and atomic provider/database deletion recovery are separate concerns. A successful provider deletion followed by database failure still needs the storage lifecycle recovery addressed separately by CF-044.

## Verification and provider reference

PostgreSQL tests use disposable schemas and mocked provider/identity boundaries. They verify real service/API calls, provider mismatch rejection, two-organization isolation, derived metadata, resource-specific deletion, blocked legacy/forged keys, exact-key cleanup and existing quota/outbox behavior. No real asset uploads or deletions are performed by these tests.

The implementation follows Cloudinary's documented [Admin API resource lookup](https://cloudinary.com/documentation/admin_api), [resource types, raw extensions and deletion API](https://cloudinary.com/documentation/image_upload_api_reference), and [versioned delivery URL structure](https://cloudinary.com/documentation/image_transformations).
