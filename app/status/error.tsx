"use client";
import { emergencyStatusUrl } from "@/config/emergency-status";
const independentUrl = emergencyStatusUrl(process.env.NEXT_PUBLIC_EMERGENCY_STATUS_URL, [
  process.env.NEXT_PUBLIC_APP_URL || "https://client-flow.in",
  process.env.NEXT_PUBLIC_STATUS_URL || "https://status.client-flow.in",
]);
export default function StatusError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <section aria-labelledby="status-unavailable">
      <h1 id="status-unavailable" className="text-2xl font-semibold">
        Status information is unavailable
      </h1>
      <p className="my-4">
        We could not load the application status data. This does not confirm that services are
        healthy.
      </p>
      {independentUrl && (
        <p className="my-4">
          <a className="underline" href={independentUrl} rel="noreferrer">
            Independent emergency updates
          </a>
        </p>
      )}
      <button className="rounded border px-4 py-2" onClick={retry}>
        Try loading status again
      </button>
    </section>
  );
}
