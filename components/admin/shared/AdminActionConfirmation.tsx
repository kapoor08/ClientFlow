"use client";

import { useRef, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import { Tooltip, TooltipProvider, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { BASE_BTN, DANGER_BTN, WARNING_BTN } from "@/components/data-table/RowActions";

const unconfirmed =
  "Unable to confirm the change. Refresh the list and check this item's state before retrying.";

/** Map failures to reviewed text rather than rendering arbitrary response bodies. */
export async function adminMutationRequest(
  url: string,
  init: RequestInit,
): Promise<{ error?: string }> {
  const response = await fetch(url, init);
  if (response.status === 401 || response.status === 403)
    return {
      error:
        "Your session or permissions changed. Sign in with a platform-admin account and refresh.",
    };
  if (response.status === 404)
    return { error: "This item no longer exists. Refresh the list before trying again." };
  if (response.status === 409)
    return {
      error: "This item changed. Refresh the list and review its current state before retrying.",
    };
  if (response.status === 429)
    return { error: "Too many requests. Wait a moment, then review the item before retrying." };
  if (!response.ok) return { error: unconfirmed };
  if (response.status === 204) return {};
  const result = await response.json();
  return result?.ok === true ? {} : { error: unconfirmed };
}

export function AdminActionConfirmation({
  triggerLabel,
  title,
  description,
  confirmLabel,
  pendingLabel,
  icon,
  onConfirm,
  onSuccess,
  triggerVariant = "danger",
  destructive = true,
  failureMessage = unconfirmed,
}: {
  triggerLabel: string;
  title: string;
  description: string;
  confirmLabel: string;
  pendingLabel: string;
  icon: ReactNode;
  onConfirm: () => Promise<{ error?: string }>;
  onSuccess: () => void;
  triggerVariant?: "default" | "warning" | "danger";
  destructive?: boolean;
  failureMessage?: string;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const locked = useRef(false);
  async function confirm() {
    if (locked.current) return;
    locked.current = true;
    setPending(true);
    setError("");
    try {
      const result = await onConfirm();
      if (result.error) {
        setError(result.error);
        return;
      }
      setOpen(false);
      onSuccess();
    } catch {
      setError(failureMessage);
    } finally {
      locked.current = false;
      setPending(false);
    }
  }
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!locked.current) {
          setOpen(next);
          if (next) setError("");
        }
      }}
    >
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <AlertDialogTrigger asChild>
              <button
                type="button"
                aria-label={triggerLabel}
                disabled={pending}
                className={
                  triggerVariant === "danger"
                    ? DANGER_BTN
                    : triggerVariant === "warning"
                      ? WARNING_BTN
                      : BASE_BTN
                }
              >
                {pending ? <Loader2 size={14} aria-hidden="true" className="animate-spin" /> : icon}
              </button>
            </AlertDialogTrigger>
          </TooltipTrigger>
          <TooltipContent>{triggerLabel}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <AlertDialogContent
        aria-busy={pending}
        onEscapeKeyDown={(event) => {
          if (locked.current) event.preventDefault();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription className="break-words">{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <Button
            type="button"
            variant={destructive ? "destructive" : "default"}
            disabled={pending}
            onClick={() => void confirm()}
          >
            {pending ? pendingLabel : confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
