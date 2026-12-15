import { requirePlatformAdminPage } from "@/server/auth/admin-page";
import { getAdminDashboardStats } from "@/server/admin/dashboard";
import AdminDashboardPage from "./index";

export default async function Page() {
  await requirePlatformAdminPage();
  const stats = await getAdminDashboardStats();
  return <AdminDashboardPage stats={stats} />;
}
