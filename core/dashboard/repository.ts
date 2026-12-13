import type { HttpOptions } from "@/core/infrastructure/http";
import { http } from "@/core/infrastructure";
import type { DashboardContext } from "./entity";

export async function fetchDashboardContext(
  request: Pick<HttpOptions, "signal"> = {},
): Promise<DashboardContext> {
  return http<DashboardContext>("/api/dashboard", request);
}
