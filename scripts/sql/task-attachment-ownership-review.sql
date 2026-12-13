-- Read-only CF-104 review. Do not infer ownership from an old URL, key or MIME.
-- Run privately against the intended target after migration 0056.
SELECT a.organization_id, count(*) AS unbound_legacy_attachments
FROM public.task_attachments a WHERE a.upload_intent_id IS NULL
GROUP BY a.organization_id ORDER BY a.organization_id;

SELECT a.id, a.organization_id, a.task_id
FROM public.task_attachments a
LEFT JOIN public.task_attachment_upload_intents i ON i.id=a.upload_intent_id
WHERE a.upload_intent_id IS NOT NULL AND (
  i.id IS NULL OR i.state<>'committed' OR a.storage_provider<>'cloudinary'
  OR ROW(a.organization_id,a.task_id,a.uploaded_by_user_id,a.storage_key,a.resource_type,a.storage_url,a.mime_type,a.size_bytes)
     IS DISTINCT FROM ROW(i.organization_id,i.task_id,i.user_id,i.storage_key,i.resource_type,i.verified_url,i.verified_mime,i.verified_bytes)
);
