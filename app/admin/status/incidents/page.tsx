import { requirePlatformAdminPage } from "@/server/auth/admin-page";
import { listAdminIncidents } from "@/server/admin/status-incidents";
import { listAdminComponents } from "@/server/admin/status-components";
import AdminIncidentsPage from "./index";
import { collectionQuery, type AdminSearchParams } from "@/schemas/admin/collection-views";

export default async function Page({ searchParams }: { searchParams: Promise<AdminSearchParams> }) {
  await requirePlatformAdminPage();
  const params = await searchParams;
  const [active, resolved, components] = await Promise.all([
    listAdminIncidents({ ...collectionQuery(params, "active", []), state: "active" }),
    listAdminIncidents({ ...collectionQuery(params, "resolved", []), state: "resolved" }),
    listAdminComponents(),
  ]);
  return <AdminIncidentsPage active={active} resolved={resolved} components={components} />;
}
