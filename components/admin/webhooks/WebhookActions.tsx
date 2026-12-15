"use client";
import { ToggleLeft, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import {
  AdminActionConfirmation,
  adminMutationRequest,
} from "@/components/admin/shared/AdminActionConfirmation";

export function WebhookActions({
  webhookId,
  webhookName,
  orgName,
  isActive,
}: {
  webhookId: string;
  webhookName: string;
  orgName: string;
  isActive: boolean;
}) {
  const router = useRouter();
  const target = `webhook “${webhookName}” in ${orgName}`;
  const endpoint = `/api/admin/webhooks/${encodeURIComponent(webhookId)}`;
  return (
    <div className="flex items-center gap-0.5">
      {isActive && (
        <AdminActionConfirmation
          key="deactivate"
          triggerLabel="Deactivate"
          title="Deactivate webhook?"
          description={`Deactivate ${target}? Integrations relying on it will stop receiving new deliveries. Requests already in progress may finish.`}
          confirmLabel="Deactivate webhook"
          pendingLabel="Deactivating…"
          icon={<ToggleLeft size={14} aria-hidden="true" />}
          triggerVariant="warning"
          onConfirm={() =>
            adminMutationRequest(endpoint, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "deactivate" }),
            })
          }
          onSuccess={() => {
            toast.success("Webhook deactivated.");
            router.refresh();
          }}
        />
      )}
      <AdminActionConfirmation
        key="delete"
        triggerLabel="Delete"
        title="Delete webhook?"
        description={`Permanently delete ${target}? Integrations relying on it will stop receiving new deliveries. This cannot be undone.`}
        confirmLabel="Delete webhook"
        pendingLabel="Deleting…"
        icon={<Trash2 size={14} aria-hidden="true" />}
        onConfirm={() => adminMutationRequest(endpoint, { method: "DELETE" })}
        onSuccess={() => {
          toast.success("Webhook deleted.");
          router.refresh();
        }}
      />
    </div>
  );
}
