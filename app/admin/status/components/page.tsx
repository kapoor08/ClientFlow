import { requirePlatformAdminPage } from "@/server/auth/admin-page";
import { listAdminComponents } from "@/server/admin/status-components";
import AdminStatusComponentsPage from "./index";

export default async function Page() {
  await requirePlatformAdminPage();
  const components = await listAdminComponents();
  return <AdminStatusComponentsPage components={components} />;
}
