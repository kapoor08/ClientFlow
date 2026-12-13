import { Users, FolderOpen, Briefcase, CheckSquare, MessageSquare, Upload } from "lucide-react";
import type { BillingContext } from "@/core/billing/entity";
import { usagePercent } from "@/core/billing/entity";

// ─── UsageCard ────────────────────────────────────────────────────────────────

function UsageCard({
  icon: Icon,
  label,
  used,
  limit,
}: {
  icon: typeof Users;
  label: string;
  used: number;
  limit: number | null;
}) {
  const pct = usagePercent(used, limit);
  const isNearLimit = limit !== null && pct >= 80;

  return (
    <div
      className={`bg-card rounded-lg border p-4 ${isNearLimit ? "border-warning/50" : "border-border"}`}
    >
      <div className="mb-2 flex items-center gap-2">
        <Icon size={14} className="text-muted-foreground" />
        <p className="text-muted-foreground text-xs">{label}</p>
      </div>
      <p className="font-display text-foreground text-xl font-bold">
        {used}
        {limit !== null && (
          <span className="text-muted-foreground ml-1 text-sm font-normal">/ {limit}</span>
        )}
        {limit === null && (
          <span className="text-muted-foreground ml-1 text-sm font-normal">/ ∞</span>
        )}
      </p>
      {limit !== null && (
        <div className="mt-2">
          <div className="bg-secondary h-1 w-full overflow-hidden rounded-full">
            <div
              className={`h-full rounded-full transition-all ${isNearLimit ? "bg-warning" : "bg-primary"}`}
              style={{ width: `${pct}%` }}
            />
          </div>
          <p
            className={`mt-1 text-[10px] ${isNearLimit ? "text-warning" : "text-muted-foreground"}`}
          >
            {pct}% used
          </p>
        </div>
      )}
    </div>
  );
}

// ─── UsageSection ─────────────────────────────────────────────────────────────

export function UsageSection({ usage }: { usage: BillingContext["usage"] }) {
  return (
    <>
      <h2 className="font-display text-foreground mb-3 text-lg font-semibold">Usage</h2>
      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        <UsageCard
          icon={Users}
          label="Team Members"
          used={usage.members.used}
          limit={usage.members.limit}
        />
        <UsageCard
          icon={FolderOpen}
          label="Projects"
          used={usage.projects.used}
          limit={usage.projects.limit}
        />
        <UsageCard
          icon={Briefcase}
          label="Clients"
          used={usage.clients.used}
          limit={usage.clients.limit}
        />
      </div>

      <h2 className="font-display text-foreground mb-3 text-lg font-semibold">
        This Month&apos;s Activity
      </h2>
      <p className="text-muted-foreground mb-3 text-sm">
        Monthly activity limits reset on the first day of each month at 00:00 UTC, regardless of
        your workspace timezone or subscription renewal date.
      </p>
      <div className="mb-8 grid gap-3 sm:grid-cols-3">
        <UsageCard
          icon={CheckSquare}
          label="Tasks Created"
          used={usage.tasksThisMonth.used}
          limit={usage.tasksThisMonth.limit}
        />
        <UsageCard
          icon={MessageSquare}
          label="Comments"
          used={usage.commentsThisMonth.used}
          limit={usage.commentsThisMonth.limit}
        />
        <UsageCard
          icon={Upload}
          label="File Uploads"
          used={usage.fileUploadsThisMonth.used}
          limit={usage.fileUploadsThisMonth.limit}
        />
      </div>
    </>
  );
}
