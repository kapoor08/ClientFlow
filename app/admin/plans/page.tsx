import { requirePlatformAdminPage } from "@/server/auth/admin-page";
import { getAdminPlansWithLimits } from "@/server/admin/plans";
import AdminPlansPage from "./index";

export default async function Page() {
  await requirePlatformAdminPage();
  const plansData = await getAdminPlansWithLimits();
  return <AdminPlansPage plansData={plansData} />;
}
