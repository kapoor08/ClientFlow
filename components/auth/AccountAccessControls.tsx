"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { signOutAndNavigate } from "@/core/auth/repository";

const subscribe = () => () => {};
const failure = "Unable to switch accounts. Please try again.";

/** Available without workspace billing permissions or a query-provider dependency. */
export function AccountAccessControls({
  email,
  workspaceName,
  disabled = false,
  onPendingChange,
}: {
  email: string;
  workspaceName?: string | null;
  disabled?: boolean;
  onPendingChange?: (pending: boolean) => void;
}) {
  const ready = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  const locked = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function switchAccount() {
    if (!ready || disabled || locked.current) return;
    locked.current = true;
    setPending(true);
    setError("");
    onPendingChange?.(true);
    try {
      await signOutAndNavigate("/auth/sign-in");
    } catch {
      locked.current = false;
      setPending(false);
      onPendingChange?.(false);
      setError(failure);
      // Query retirement may remount this control after a confirmed logout denial.
      // Sonner retains this safe notice across that remount.
      toast.error(failure);
    }
  }
  return (
    <section
      aria-label="Current account"
      className="border-border bg-card w-full max-w-4xl rounded-xl border p-4"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 text-sm">
          <p className="break-all">
            Signed in as <span className="font-medium">{email}</span>
          </p>
          {workspaceName && (
            <p className="text-muted-foreground break-words">Workspace: {workspaceName}</p>
          )}
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={!ready || disabled || pending}
          onClick={() => void switchAccount()}
        >
          {pending ? "Switching account..." : "Sign out and switch account"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-destructive mt-2 text-sm">
          {error}
        </p>
      )}
    </section>
  );
}
