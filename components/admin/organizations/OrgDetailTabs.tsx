"use client";

import { adminTimestamp } from "@/utils/admin-time";

import { RelativeTime } from "@/components/admin/shared/RelativeTime";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { type ColumnDef } from "@/components/data-table";
import type { AdminOrganizationDetail as Detail } from "@/types/admin/organization-detail";
import { useTransition } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { OrgCollectionTable } from "./OrgCollectionTable";
import { collectionHref } from "@/components/admin/shared/CollectionNavigation";
type MemberRow = Detail["members"][number];
type ProjectRow = Detail["projects"][number];
type ClientRow = Detail["clients"][number];

const TABS = ["overview", "members", "projects", "clients", "subscription", "settings"] as const;
const TAB_LABELS: Record<(typeof TABS)[number], string> = {
  overview: "Overview",
  members: "Members",
  projects: "Projects",
  clients: "Clients",
  subscription: "Subscription",
  settings: "Settings",
};

const ROLE_BADGE: Record<string, string> = {
  owner: "bg-brand-100 text-primary",
  admin: "bg-cf-accent-100 text-cf-accent-600",
  manager: "bg-info/10 text-info",
  member: "bg-secondary text-muted-foreground",
};

export function OrgDetailTabs({ detail }: { detail: Detail }) {
  const { org, settings, members, projects, clients, subscription } = detail;
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();

  return (
    <Tabs
      value={detail.tab}
      onValueChange={(value) =>
        startTransition(() =>
          router.push(
            collectionHref(pathname, new URLSearchParams(params.toString()), { tab: value }),
            { scroll: false },
          ),
        )
      }
      className="space-y-6"
      aria-busy={pending}
    >
      <TabsList
        variant="line"
        className="border-border w-full flex-wrap justify-start border-b pb-1 group-data-horizontal/tabs:h-auto sm:w-fit"
      >
        {TABS.map((t) => (
          <TabsTrigger
            key={t}
            value={t}
            disabled={pending}
            className="h-9 flex-none cursor-pointer px-3 sm:px-4"
          >
            {TAB_LABELS[t]}
          </TabsTrigger>
        ))}
      </TabsList>

      <TabsContent value="overview">
        <OverviewGrid org={org} />
      </TabsContent>

      <TabsContent value="members">
        {detail.collection?.key === "members" && (
          <MembersTable members={members} collection={detail.collection} />
        )}
      </TabsContent>

      <TabsContent value="projects">
        {detail.collection?.key === "projects" && (
          <ProjectsTable projects={projects} collection={detail.collection} />
        )}
      </TabsContent>

      <TabsContent value="clients">
        {detail.collection?.key === "clients" && (
          <ClientsTable clients={clients} collection={detail.collection} />
        )}
      </TabsContent>

      <TabsContent value="subscription">
        <SubscriptionGrid subscription={subscription} />
      </TabsContent>

      <TabsContent value="settings">
        <SettingsGrid settings={settings} />
      </TabsContent>
    </Tabs>
  );
}

// ─── Tables ──────────────────────────────────────────────────────────────────

function MembersTable({
  members,
  collection,
}: {
  members: MemberRow[];
  collection: NonNullable<Detail["collection"]>;
}) {
  const columns: ColumnDef<MemberRow>[] = [
    {
      key: "userName",
      header: "Member",
      sortable: true,
      cell: (m) => (
        <div>
          <p className="text-foreground font-medium">{m.userName}</p>
          <p className="text-muted-foreground text-xs">{m.userEmail}</p>
        </div>
      ),
    },
    {
      key: "roleName",
      header: "Role",
      sortable: true,
      cell: (m) => (
        <span
          className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium capitalize ${ROLE_BADGE[m.roleKey] ?? "bg-secondary text-muted-foreground"}`}
        >
          {m.roleName}
        </span>
      ),
    },
    {
      key: "status",
      header: "Status",
      sortable: true,
      cell: (m) => (
        <span
          className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium capitalize ${m.status === "active" ? "bg-success/10 text-success" : "bg-secondary text-muted-foreground"}`}
        >
          {m.status}
        </span>
      ),
    },
    {
      key: "joinedAt",
      header: "Joined",
      sortable: true,
      cell: (m) => (
        <span className="text-muted-foreground text-xs">
          {m.joinedAt ? <RelativeTime value={m.joinedAt} /> : "-"}
        </span>
      ),
    },
  ];

  return (
    <OrgCollectionTable data={members} columns={columns} collection={collection} label="Members" />
  );
}

function ProjectsTable({
  projects,
  collection,
}: {
  projects: ProjectRow[];
  collection: NonNullable<Detail["collection"]>;
}) {
  const columns: ColumnDef<ProjectRow>[] = [
    {
      key: "name",
      header: "Project",
      sortable: true,
      cell: (p) => <span className="text-foreground font-medium">{p.name}</span>,
    },
    {
      key: "status",
      header: "Status",
      sortable: true,
      cell: (p) => (
        <span className="bg-secondary text-muted-foreground inline-flex rounded-full px-2 py-0.5 text-xs capitalize">
          {p.status}
        </span>
      ),
    },
    {
      key: "createdAt",
      header: "Created",
      sortable: true,
      cell: (p) => (
        <span className="text-muted-foreground text-xs">
          {<RelativeTime value={p.createdAt} />}
        </span>
      ),
    },
  ];

  return (
    <OrgCollectionTable
      data={projects}
      columns={columns}
      collection={collection}
      label="Projects"
    />
  );
}

function ClientsTable({
  clients,
  collection,
}: {
  clients: ClientRow[];
  collection: NonNullable<Detail["collection"]>;
}) {
  const columns: ColumnDef<ClientRow>[] = [
    {
      key: "name",
      header: "Client",
      sortable: true,
      cell: (c) => <span className="text-foreground font-medium">{c.name}</span>,
    },
    {
      key: "status",
      header: "Status",
      sortable: true,
      cell: (c) => (
        <span className="bg-secondary text-muted-foreground inline-flex rounded-full px-2 py-0.5 text-xs capitalize">
          {c.status}
        </span>
      ),
    },
    {
      key: "createdAt",
      header: "Created",
      sortable: true,
      cell: (c) => (
        <span className="text-muted-foreground text-xs">
          {<RelativeTime value={c.createdAt} />}
        </span>
      ),
    },
  ];

  return (
    <OrgCollectionTable data={clients} columns={columns} collection={collection} label="Clients" />
  );
}

// ─── Read-only grids (Overview / Subscription / Settings) ───────────────────

function InfoCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="border-border bg-card min-w-0 rounded-xl border p-4">
      <p className="text-muted-foreground mb-1 text-xs">{label}</p>
      <p className="text-foreground text-sm font-medium break-words">{value}</p>
    </div>
  );
}

function OverviewGrid({ org }: { org: Detail["org"] }) {
  const rows: [string, string][] = [
    ["Name", org.name],
    ["Slug", org.slug],
    ["Status", org.isActive ? "Active" : "Suspended"],
    ["Created", adminTimestamp(org.createdAt)],
    ["Timezone", org.timezone ?? "-"],
    ["Currency", org.currencyCode ?? "-"],
  ];
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {rows.map(([label, value]) => (
        <InfoCard key={label} label={label} value={value} />
      ))}
    </div>
  );
}

function SubscriptionGrid({ subscription }: { subscription: Detail["subscription"] }) {
  if (!subscription) {
    return (
      <div className="border-border bg-card text-muted-foreground rounded-xl border p-8 text-center text-sm">
        No active subscription.
      </div>
    );
  }
  const rows: [string, string][] = [
    ["Plan", subscription.planName],
    ["Status", subscription.status],
    ["Billing cycle", subscription.billingCycle ?? "-"],
    [
      "Current period end",
      subscription.currentPeriodEnd ? adminTimestamp(subscription.currentPeriodEnd) : "-",
    ],
    ["Stripe Customer ID", subscription.stripeCustomerId ?? "-"],
    ["Stripe Subscription ID", subscription.stripeSubscriptionId ?? "-"],
  ];
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={label} className="border-border bg-card min-w-0 rounded-xl border p-4">
          <p className="text-muted-foreground mb-1 text-xs">{label}</p>
          <p className="text-foreground font-mono text-sm font-medium break-all">{value}</p>
        </div>
      ))}
    </div>
  );
}

function SettingsGrid({ settings }: { settings: Detail["settings"] }) {
  if (!settings) {
    return (
      <div className="border-border bg-card text-muted-foreground rounded-xl border p-8 text-center text-sm">
        No settings found.
      </div>
    );
  }
  const rows: [string, string][] = [
    ["Email verification required", settings.requireEmailVerification ? "Yes" : "No"],
    ["Session timeout", settings.sessionTimeoutHours ? `${settings.sessionTimeoutHours}h` : "None"],
    ["IP allowlist", settings.ipAllowlist?.length ? settings.ipAllowlist.join(", ") : "None"],
    ["Brand color", settings.brandColor ?? "Default"],
    ["Logo", settings.hasLogo ? "Set" : "None"],
    [
      "Onboarding completed",
      settings.onboardingCompletedAt ? adminTimestamp(settings.onboardingCompletedAt) : "No",
    ],
  ];
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {rows.map(([label, value]) => (
        <InfoCard key={label} label={label} value={value} />
      ))}
    </div>
  );
}

// ─── Helpers ────────────────────────────────────────────────────────────────
