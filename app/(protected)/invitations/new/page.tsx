import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { redirect } from "next/navigation";
import { ListPageLayout } from "@/components/layout/templates/ListPageLayout";
import { InviteForm } from "@/components/forms/invitations";
import { getInvitationsModuleAccessForUser } from "@/server/invitations";
import { getServerSession } from "@/server/auth/session";

export default async function NewInvitationPage() {
  const session = await getServerSession({ feature: "teams" });
  const access = await getInvitationsModuleAccessForUser(session!.user.id);

  if (!access || !access.canWrite) {
    redirect("/unauthorized");
  }

  return (
    <ListPageLayout
      title="Send Invitation"
      description="Invite someone to join your organization. They will receive an email with a link to accept."
      action={
        <Link
          href="/invitations"
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-sm transition-colors"
        >
          <ArrowLeft size={14} />
          Back to Invitations
        </Link>
      }
    >
      <InviteForm />
    </ListPageLayout>
  );
}
