import "server-only";
import { redirect } from "next/navigation";
import { getSessionAccess } from "./session";
import { SessionAccessError } from "./session-policy";

/** Call before any page data read, independently of layout rendering. */
export async function requirePlatformAdminPage() {
  try {
    const access = await getSessionAccess({ action: "platform-admin" });
    if (!access) redirect("/auth/sign-in");
    return access.session;
  } catch (error) {
    if (error instanceof SessionAccessError) redirect(error.redirectTo);
    throw error;
  }
}
