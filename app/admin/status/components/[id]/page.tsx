import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePlatformAdminPage } from "@/server/auth/admin-page";
import { getAdminProbeDiagnostics } from "@/server/admin/probe-diagnostics";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  await requirePlatformAdminPage();
  const { id } = await params;
  const detail = await getAdminProbeDiagnostics(id);
  if (!detail) notFound();
  return (
    <div className="space-y-6">
      <Link href="/admin/status/components" className="underline">
        Back to status components
      </Link>
      <h1 className="text-2xl font-semibold">{detail.name}: probe diagnostics</h1>
      <p>
        Read-only snapshot. Opening or refreshing this page does not run a probe, change service
        state, or open an incident.
      </p>
      <dl className="grid gap-3 rounded-lg border p-4 sm:grid-cols-2">
        {Object.entries({
          Monitoring: detail.isActive
            ? "Active"
            : "Inactive — scheduled probes skip this component",
          "Cached state": detail.currentState,
          "State updated (UTC)": detail.stateUpdatedAt ?? "Never",
          "State from current records": detail.derivedState,
          Configuration: detail.configuration,
          "Credential presence": detail.credential,
          "Auto-incident threshold":
            detail.autoOpenIncidentAfterMin === null
              ? "Disabled"
              : `${detail.autoOpenIncidentAfterMin} consecutive outage minutes`,
        }).map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-muted-foreground text-sm">{label}</dt>
            <dd className="break-words">{value}</dd>
          </div>
        ))}
      </dl>
      <p>
        Fresh state uses the latest five checks: three leading failures mean outage; other failures
        mean degraded; all successes mean operational. Missing, stale or future-dated latest checks
        mean unknown. An active maintenance window overrides this. Cached state can differ until the
        next probe cycle. Historical checks may use an older configuration; they do not store
        configuration snapshots.
      </p>
      <p>
        A cron or Probe now API returning HTTP 200 means the job completed. Target HTTP status and
        probe success below determine service health. Credential presence does not prove validity.
        No requests are sent to providers from this page.
      </p>
      <h2 className="text-lg font-medium">Latest check and recent history</h2>
      <p>
        Up to 50 recorded checks, newest first. Times are UTC. Refresh the page for newer records.
        Raw errors, URL paths/queries, request bodies and secret values are withheld.
      </p>
      {detail.checks.length === 0 ? (
        <p>No checks recorded.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Recent recorded probe results</caption>
            <thead>
              <tr>
                {[
                  "Checked at (UTC)",
                  "Result",
                  "Target HTTP status",
                  "Latency",
                  "Category / guidance",
                ].map((value) => (
                  <th key={value} scope="col" className="p-2">
                    {value}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {detail.checks.map((check) => (
                <tr key={check.id} className="border-t">
                  <td className="p-2">
                    <time dateTime={check.checkedAt}>{check.checkedAt}</time>
                  </td>
                  <td className="p-2">{check.success ? "Passed" : "Failed"}</td>
                  <td className="p-2">{check.httpStatus ?? "Not recorded"}</td>
                  <td className="p-2">
                    {check.latencyMs === null ? "Not recorded" : `${check.latencyMs} ms`}
                  </td>
                  <td className="p-2">
                    <p className="font-medium">{check.category}</p>
                    <p>{check.explanation}</p>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
