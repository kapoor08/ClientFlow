"use client";
import { bindWorkspaceAction } from "@/core/infrastructure/workspace-fetch";
import { workspaceUrl } from "@/core/infrastructure/workspace-fetch";
import { registerTransitionCleanup } from "@/core/infrastructure/query-transition";

import { useEffect, useRef, useState, useTransition } from "react";
import { formatDistanceToNow } from "date-fns";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { replyToTicketAction as unbound_replyToTicketAction } from "@/server/actions/support";
import type { PortalTicketMessage } from "@/server/support";
import { useRouter } from "next/navigation";
import { DEFAULT_HISTORY_PAGE_SIZE, type TicketStreamPosition } from "@/schemas/history-pagination";
const replyToTicketAction = bindWorkspaceAction(unbound_replyToTicketAction);

type Props = {
  ticketId: string;
  initialMessages: PortalTicketMessage[];
  isClosed: boolean;
  historyCursor?: string | null;
  streamPosition?: TicketStreamPosition;
};

export function TicketThread({
  ticketId,
  initialMessages,
  isClosed,
  historyCursor = null,
  streamPosition,
}: Props) {
  const router = useRouter();
  const historyKey = JSON.stringify([ticketId, historyCursor, initialMessages.map((m) => m.id)]);
  const [window, setWindow] = useState({
    key: historyKey,
    messages: initialMessages,
    refreshNeeded: false,
  });
  if (window.key !== historyKey)
    setWindow({ key: historyKey, messages: initialMessages, refreshNeeded: false });
  const messages = window.key === historyKey ? window.messages : initialMessages;
  const [body, setBody] = useState("");
  const [isPending, startTransition] = useTransition();
  const bottomRef = useRef<HTMLDivElement>(null);

  // SSE subscription for real-time new messages
  useEffect(() => {
    if (historyCursor || window.refreshNeeded) return;
    let active = true;
    let es: EventSource | undefined;
    const dispose = registerTransitionCleanup(() => {
      active = false;
      if (!es) return;
      es.onmessage = null;
      es.onerror = null;
      es.close();
    });
    if (!active) return dispose;
    const lastMsg = messages[messages.length - 1];
    const since = streamPosition
      ? streamPosition.at + "Z"
      : lastMsg
        ? new Date(lastMsg.createdAt).toISOString()
        : new Date(0).toISOString();

    try {
      es = new EventSource(
        workspaceUrl(
          `/api/support/tickets/${ticketId}/stream?since=${encodeURIComponent(since)}${streamPosition ? `&afterAt=${encodeURIComponent(streamPosition.at)}&afterId=${encodeURIComponent(streamPosition.id)}` : ""}`,
        ),
      );
    } catch {
      dispose();
      return dispose;
    }

    es.onmessage = (e) => {
      if (!active) return;
      try {
        const msg = JSON.parse(e.data) as PortalTicketMessage;
        setWindow((prev) => {
          if (!active || prev.key !== historyKey || prev.messages.some((m) => m.id === msg.id))
            return prev;
          if (prev.messages.length >= DEFAULT_HISTORY_PAGE_SIZE * 2) {
            return { ...prev, refreshNeeded: true };
          }
          return { ...prev, messages: [...prev.messages, msg] };
        });
      } catch {
        // ignore parse errors
      }
    };

    es.onerror = () => {
      dispose();
    };

    return dispose;
  }, [ticketId, historyKey, historyCursor, window.refreshNeeded]); // eslint-disable-line react-hooks/exhaustive-deps

  // Scroll to bottom on new messages
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  function handleReply() {
    if (!body.trim()) return;
    startTransition(async () => {
      const result = await replyToTicketAction({ ticketId, body });
      if (result.error) {
        toast.error(result.error);
      } else {
        setBody("");
        if (historyCursor) router.push(`/client-portal/support/${ticketId}`);
        else router.refresh();
      }
    });
  }

  return (
    <div className="space-y-4">
      {/* Messages */}
      <div className="space-y-3">
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`rounded-xl border p-4 ${
              msg.authorRole === "admin"
                ? "border-primary/20 bg-brand-100/30"
                : "border-border bg-card"
            }`}
          >
            <div className="mb-1.5 flex items-center gap-2">
              <span
                className={`text-xs font-semibold ${
                  msg.authorRole === "admin" ? "text-primary" : "text-foreground"
                }`}
              >
                {msg.authorRole === "admin" ? "Support Team" : (msg.authorName ?? "You")}
              </span>
              <span className="text-muted-foreground text-[10px]">
                {formatDistanceToNow(new Date(msg.createdAt), { addSuffix: true })}
              </span>
            </div>
            <p className="text-foreground text-sm whitespace-pre-wrap">{msg.body}</p>
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      {/* Reply form */}
      {window.refreshNeeded && (
        <Button variant="outline" onClick={() => router.refresh()}>
          Refresh messages
        </Button>
      )}
      {!isClosed && (
        <div className="border-border bg-card rounded-xl border p-4">
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Type your reply…"
            rows={3}
            className="border-border bg-background text-foreground placeholder:text-muted-foreground focus:ring-ring w-full resize-none rounded-lg border px-3 py-2.5 text-sm focus:ring-2 focus:outline-none"
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) handleReply();
            }}
          />
          <div className="mt-2 flex items-center justify-between">
            <p className="text-muted-foreground text-[10px]">⌘Enter to send</p>
            <Button
              size="sm"
              onClick={handleReply}
              disabled={isPending || !body.trim()}
              className="gap-1.5"
            >
              <Send size={12} />
              {isPending ? "Sending…" : "Send"}
            </Button>
          </div>
        </div>
      )}

      {isClosed && (
        <p className="border-border bg-secondary/30 text-muted-foreground rounded-xl border px-4 py-3 text-center text-sm">
          This ticket is closed. Create a new ticket if you need further help.
        </p>
      )}
    </div>
  );
}
