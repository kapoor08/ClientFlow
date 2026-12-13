"use client";

import { workspaceFetch } from "@/core/infrastructure/workspace-fetch";

import { useState, useEffect, useRef } from "react";
import {
  Trash2,
  Copy,
  Check,
  Eye,
  EyeOff,
  ToggleLeft,
  ToggleRight,
  Zap,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { formatDistanceToNow } from "date-fns";
import { toast } from "sonner";

import type { WebhookItem } from "@/core/webhooks/entity";
import { revealWebhookSecret } from "@/core/webhooks/repository";
export type { WebhookItem };

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          toast.error("Could not copy signing secret.");
        }
      }}
      className="text-muted-foreground hover:bg-secondary hover:text-foreground cursor-pointer rounded p-1 transition-colors"
      title="Copy"
      aria-label="Copy signing secret"
    >
      {copied ? <Check size={13} className="text-success" /> : <Copy size={13} />}
    </button>
  );
}

function SecretCell({ webhookId }: { webhookId: string }) {
  const [secret, setSecret] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!secret) return;
    const timer = setTimeout(() => setSecret(null), 60_000);
    const hide = () => {
      if (document.hidden) setSecret(null);
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [secret]);
  async function reveal() {
    setPending(true);
    try {
      const result = await revealWebhookSecret(webhookId);
      if (mounted.current && !document.hidden) setSecret(result.secret);
    } catch {
      if (mounted.current) toast.error("Unable to reveal signing secret.");
    } finally {
      if (mounted.current) setPending(false);
    }
  }
  return (
    <div className="flex items-center gap-1">
      <span className="text-muted-foreground font-mono text-xs">
        {secret ?? "Signing secret hidden"}
      </span>
      <button
        onClick={() => (secret ? setSecret(null) : void reveal())}
        disabled={pending}
        aria-label={secret ? "Hide signing secret" : "Reveal signing secret"}
        className="text-muted-foreground hover:bg-secondary cursor-pointer rounded p-1 transition-colors"
      >
        {pending ? (
          <Loader2 size={12} className="animate-spin" />
        ) : secret ? (
          <EyeOff size={12} />
        ) : (
          <Eye size={12} />
        )}
      </button>
      {secret && <CopyButton text={secret} />}
    </div>
  );
}

export function WebhookCard({
  webhook,
  onToggle,
  onDelete,
}: {
  webhook: WebhookItem;
  onToggle: (id: string, isActive: boolean) => void;
  onDelete: (webhook: WebhookItem) => void;
}) {
  const [testing, setTesting] = useState(false);

  async function handleTest() {
    setTesting(true);
    try {
      const res = await workspaceFetch(`/api/webhooks/${webhook.id}/test`, {
        method: "POST",
      });
      const json = (await res.json()) as {
        success: boolean;
        statusCode: number;
        error: string | null;
      };
      if (json.success) {
        toast.success(`Test ping delivered (HTTP ${json.statusCode}).`);
      } else {
        toast.error(
          json.error
            ? `Delivery failed: ${json.error}`
            : `Endpoint returned HTTP ${json.statusCode}.`,
        );
      }
    } catch {
      toast.error("Failed to send test ping.");
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="rounded-card border-border bg-card shadow-cf-1 border p-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex items-center gap-2">
            <p className="text-foreground font-medium">{webhook.name}</p>
            <span
              className={`rounded-pill inline-flex px-2 py-0.5 text-[10px] font-medium ${webhook.isActive ? "bg-success/10 text-success" : "bg-secondary text-muted-foreground"}`}
            >
              {webhook.isActive ? "Active" : "Inactive"}
            </span>
          </div>
          <p className="text-muted-foreground truncate font-mono text-xs">{webhook.url}</p>
          <SecretCell key={webhook.id} webhookId={webhook.id} />
          <div className="flex flex-wrap gap-1">
            {webhook.events.map((e) => (
              <span
                key={e}
                className="rounded-pill bg-secondary text-muted-foreground px-2 py-0.5 text-[10px]"
              >
                {e}
              </span>
            ))}
          </div>
          {webhook.lastTriggeredAt && (
            <p className="text-muted-foreground text-[10px]">
              Last triggered{" "}
              {formatDistanceToNow(new Date(webhook.lastTriggeredAt), {
                addSuffix: true,
              })}
            </p>
          )}
        </div>
        <TooltipProvider delayDuration={300}>
          <div className="flex shrink-0 items-center gap-1">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 cursor-pointer"
                  onClick={handleTest}
                  disabled={testing}
                >
                  {testing ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : (
                    <Zap size={13} className="text-muted-foreground" />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent>Send test ping</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 cursor-pointer"
                  onClick={() => onToggle(webhook.id, !webhook.isActive)}
                >
                  {webhook.isActive ? (
                    <ToggleRight size={16} className="text-success" />
                  ) : (
                    <ToggleLeft size={16} className="text-muted-foreground" />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{webhook.isActive ? "Deactivate" : "Activate"}</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-danger h-7 w-7 cursor-pointer"
                  onClick={() => onDelete(webhook)}
                >
                  <Trash2 size={13} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Delete</TooltipContent>
            </Tooltip>
          </div>
        </TooltipProvider>
      </div>
    </div>
  );
}
