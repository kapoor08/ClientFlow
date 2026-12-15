"use client";
import { Ban, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import {
  AdminActionConfirmation,
  adminMutationRequest,
} from "@/components/admin/shared/AdminActionConfirmation";

export function ApiKeyActions({
  keyId,
  keyName,
  keyPrefix,
  orgName,
  isActive,
}: {
  keyId: string;
  keyName: string;
  keyPrefix: string;
  orgName: string;
  isActive: boolean;
}) {
  const router = useRouter();
  const target = `API key “${keyName}” (${keyPrefix}…) in ${orgName}`;
  const endpoint = `/api/admin/api-keys/${encodeURIComponent(keyId)}`;
  return (
    <div className="flex items-center gap-0.5">
      {isActive && (
        <AdminActionConfirmation
          key="revoke"
          triggerLabel="Revoke"
          title="Revoke API key?"
          description={`Revoke ${target}? Applications using this key will lose API access. Create and distribute a replacement key to restore the integration.`}
          confirmLabel="Revoke key"
          pendingLabel="Revoking…"
          icon={<Ban size={14} aria-hidden="true" />}
          triggerVariant="warning"
          onConfirm={() =>
            adminMutationRequest(endpoint, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "revoke" }),
            })
          }
          onSuccess={() => {
            toast.success("Key revoked.");
            router.refresh();
          }}
        />
      )}
      <AdminActionConfirmation
        key="delete"
        triggerLabel="Delete"
        title="Delete API key?"
        description={`Permanently delete ${target}? Applications using this key will lose API access. This cannot be undone.`}
        confirmLabel="Delete key"
        pendingLabel="Deleting…"
        icon={<Trash2 size={14} aria-hidden="true" />}
        onConfirm={() => adminMutationRequest(endpoint, { method: "DELETE" })}
        onSuccess={() => {
          toast.success("Key deleted.");
          router.refresh();
        }}
      />
    </div>
  );
}
