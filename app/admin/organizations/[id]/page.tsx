import { requirePlatformAdminPage } from "@/server/auth/admin-page";
import { notFound } from "next/navigation";
import { getAdminOrgDetail } from "@/server/admin/organizations";
import AdminOrgDetailPage from "./index";
import type { AdminSearchParams } from "@/schemas/admin/collection-views";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<AdminSearchParams>;
}) {
  await requirePlatformAdminPage();
  const { id } = await params;
  const detail = await getAdminOrgDetail(id, await searchParams);
  if (!detail) notFound();
  return <AdminOrgDetailPage detail={detail} />;
}
