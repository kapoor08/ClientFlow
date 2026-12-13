import { readModuleForPage } from "@/server/auth/page-access";
import { redirect } from "next/navigation";
import { getServerSession } from "@/server/auth/session";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { getPortalInvoicesForUser } from "@/server/client-portal";
import { Receipt, ExternalLink } from "lucide-react";
import { formatCurrency } from "@/utils/currency";
import { EmptyState } from "@/components/shared";

const STATUS_STYLES: Record<string, string> = {
  paid: "bg-success/10 text-success",
  open: "bg-info/10 text-info",
  draft: "bg-secondary text-muted-foreground",
  uncollectible: "bg-danger/10 text-danger",
  void: "bg-secondary text-muted-foreground",
};

const STATUS_LABELS: Record<string, string> = {
  paid: "Paid",
  open: "Open",
  draft: "Draft",
  uncollectible: "Uncollectible",
  void: "Void",
};

export default async function ClientPortalInvoicesPage() {
  const session = await getServerSession({ feature: "client-portal" });
  if (!session?.user) redirect("/auth/sign-in");

  const ctx = await getOrganizationSettingsContextForUser(session.user.id);
  if (!ctx || ctx.roleKey !== "client") redirect("/dashboard");

  const invoices = await readModuleForPage(() => getPortalInvoicesForUser(session.user.id));
  if (!invoices) redirect("/dashboard");

  return (
    <div>
      <div className="mb-6">
        <h1 className="font-display text-foreground text-2xl font-semibold">Invoices</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          {invoices.length} invoice{invoices.length !== 1 ? "s" : ""} on record
        </p>
      </div>

      {invoices.length === 0 ? (
        <EmptyState
          icon={Receipt}
          title="No invoices yet"
          description="Invoices will appear here once they are issued."
        />
      ) : (
        <div className="rounded-card border-border bg-card shadow-cf-1 overflow-hidden border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-border bg-secondary/50 border-b">
                <th className="text-muted-foreground px-4 py-3 text-left text-xs font-semibold">
                  Date
                </th>
                <th className="text-muted-foreground px-4 py-3 text-left text-xs font-semibold">
                  Status
                </th>
                <th className="text-muted-foreground px-4 py-3 text-right text-xs font-semibold">
                  Amount
                </th>
                <th className="text-muted-foreground hidden px-4 py-3 text-left text-xs font-semibold md:table-cell">
                  Due
                </th>
                <th className="text-muted-foreground hidden px-4 py-3 text-left text-xs font-semibold md:table-cell">
                  Paid
                </th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {invoices.map((inv) => (
                <tr
                  key={inv.id}
                  className="border-border hover:bg-secondary/30 border-b transition-colors last:border-0"
                >
                  <td className="text-foreground px-4 py-3">
                    {new Date(inv.createdAt).toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                    })}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-pill inline-flex px-2 py-0.5 text-xs font-medium ${STATUS_STYLES[inv.status] ?? "bg-secondary text-muted-foreground"}`}
                    >
                      {STATUS_LABELS[inv.status] ?? inv.status}
                    </span>
                  </td>
                  <td className="text-foreground px-4 py-3 text-right font-medium">
                    {inv.status === "paid"
                      ? formatCurrency(inv.amountPaidCents, inv.currencyCode)
                      : formatCurrency(inv.amountDueCents, inv.currencyCode)}
                  </td>
                  <td className="text-muted-foreground hidden px-4 py-3 text-xs md:table-cell">
                    {inv.dueAt
                      ? new Date(inv.dueAt).toLocaleDateString("en-US", {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                          timeZone: "UTC",
                        })
                      : "-"}
                  </td>
                  <td className="text-muted-foreground hidden px-4 py-3 text-xs md:table-cell">
                    {inv.paidAt
                      ? new Date(inv.paidAt).toLocaleDateString("en-US", {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        })
                      : "-"}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {inv.invoiceUrl ? (
                      <a
                        href={inv.invoiceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-primary inline-flex items-center gap-1 text-xs hover:underline"
                      >
                        <ExternalLink size={13} />
                        View
                      </a>
                    ) : (
                      <span className="text-muted-foreground text-xs">-</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
