import "server-only";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { DomainError } from "@/server/domain-errors";
export async function historyOrLatest<T>(href: string, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (
      error instanceof ZodError ||
      (error instanceof DomainError && error.code === "VALIDATION_FAILED")
    )
      redirect(href);
    throw error;
  }
}
