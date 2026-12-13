import "server-only";
import { redirect } from "next/navigation";
import { ModulePermissionDeniedError } from "@/server/auth/module-action";

export async function readModuleForPage<T>(load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch (error) {
    if (error instanceof ModulePermissionDeniedError && error.action === "read")
      redirect("/unauthorized");
    throw error;
  }
}
