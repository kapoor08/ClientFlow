import { requirePlatformAdminPage } from "@/server/auth/admin-page";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { user } from "@/db/auth-schema";
import { getAdminTicketDetail } from "@/server/admin/support";
import AdminTicketPage from "./index";
import { HistoryLinks } from "@/components/shared/HistoryLinks";
import { historyOrLatest } from "@/server/history-navigation";
import { parseHistorySearchParams } from "@/schemas/history-pagination";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePlatformAdminPage();
  const { id } = await params;
  const query: Record<string, string | string[] | undefined> = await (searchParams ??
    Promise.resolve({}));

  const [detail, admins] = await Promise.all([
    historyOrLatest(`/admin/support/${id}`, () =>
      getAdminTicketDetail(id, parseHistorySearchParams(query)),
    ),
    db.select({ id: user.id, name: user.name }).from(user).where(eq(user.isPlatformAdmin, true)),
  ]);

  if (!detail) notFound();

  return (
    <>
      <HistoryLinks
        href={`/admin/support/${id}`}
        pageInfo={detail.messagePageInfo}
        isOlder={!!query.cursor}
        noun="messages"
      />
      <AdminTicketPage detail={detail} adminOptions={admins} />
    </>
  );
}
