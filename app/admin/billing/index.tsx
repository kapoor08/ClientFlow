import { TrendingUp, CreditCard, UserCheck } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { SubscriptionsTable } from "@/components/admin/billing";
import type { getAdminBillingStats, AdminSubscriptionRow } from "@/server/admin/billing";
import type { PaginationMeta } from "@/utils/pagination";

type Stats = Awaited<ReturnType<typeof getAdminBillingStats>>;

type PlanOption = { value: string; label: string };

type Props = {
  stats: Stats;
  data: AdminSubscriptionRow[];
  pagination: PaginationMeta;
  planOptions: PlanOption[];
  planFilterOptions: PlanOption[];
};

function fmt(cents: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
  }).format(cents / 100);
}

export default function AdminBillingPage({
  stats,
  data,
  pagination,
  planOptions,
  planFilterOptions,
}: Props) {
  return (
    <div>
      <PageHeader
        title="Billing"
        description="USD plan revenue estimates from current active subscriptions"
      />

      <div className="mb-8 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[
          { label: "MRR", value: fmt(stats.mrrCents), icon: TrendingUp },
          { label: "ARR", value: fmt(stats.arrCents), icon: TrendingUp },
          { label: "Active", value: stats.activeCount, icon: CreditCard },
          { label: "Trialing", value: stats.trialingCount, icon: UserCheck },
        ].map(({ label, value, icon: Icon }) => (
          <div key={label} className="border-border bg-card shadow-cf-1 rounded-xl border p-5">
            <div className="mb-3 flex items-center justify-between">
              <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                {label}
              </p>
              <Icon size={14} className="text-muted-foreground" />
            </div>
            <p className="font-display text-foreground text-2xl font-bold">{value}</p>
          </div>
        ))}
      </div>

      <SubscriptionsTable
        data={data}
        pagination={pagination}
        planOptions={planOptions}
        planFilterOptions={planFilterOptions}
      />
    </div>
  );
}
