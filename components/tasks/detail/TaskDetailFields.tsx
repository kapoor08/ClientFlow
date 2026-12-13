// Internal to TaskDetailSheet's client boundary.

import { useState, useEffect, useRef } from "react";

import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

import { formatDateTime, formatTimeAgo } from "@/utils/date";

export function RelativeTime({ iso, className }: { iso: string; className?: string }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, []);
  return <span className={className}>{formatTimeAgo(iso)}</span>;
}

/** "edited" label with a tooltip showing the exact edit time. */
export function EditedBadge({ updatedAt }: { updatedAt: string }) {
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="text-muted-foreground/50 cursor-default text-[10px] leading-none italic">
            edited
          </span>
        </TooltipTrigger>
        <TooltipContent side="top">
          <span>Edited {formatDateTime(updatedAt)}</span>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

// ─── Inline editable title ────────────────────────────────────────────────────

export function InlineTitle({
  value,
  onSave,
  editable,
}: {
  value: string;
  onSave: (v: string) => void;
  editable: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  function commit() {
    setEditing(false);
    const trimmed = draft.trim();
    if (trimmed && trimmed !== value) onSave(trimmed);
    else setDraft(value);
  }

  if (editing) {
    return (
      <input
        aria-label="Task title"
        ref={inputRef}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") {
            setDraft(value);
            setEditing(false);
          }
        }}
        className="text-foreground ring-primary/40 -mx-1 w-full rounded bg-transparent px-1 text-xl font-semibold ring-2 outline-none"
      />
    );
  }

  return (
    <h2 className="text-foreground text-xl leading-snug font-semibold">
      {editable ? (
        <button
          type="button"
          className="hover:bg-secondary/60 -mx-1 rounded px-1 text-left"
          title="Click to edit"
          onClick={() => {
            setDraft(value);
            setEditing(true);
          }}
        >
          {value}
        </button>
      ) : (
        value
      )}
    </h2>
  );
}

export const TAG_COLORS: Record<string, string> = {
  bug: "bg-danger/10 text-danger border-danger/20",
  enhancement: "bg-info/10 text-info border-info/20",
  feature: "bg-success/10 text-success border-success/20",
  improvement: "bg-warning/10 text-warning border-warning/20",
  question: "bg-purple-100 text-purple-700 border-purple-200",
  documentation: "bg-neutral-100 text-neutral-600 border-neutral-200",
  design: "bg-pink-100 text-pink-700 border-pink-200",
  blocked: "bg-danger/20 text-danger border-danger/30",
};
