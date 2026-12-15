"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { signOutAndNavigate } from "@/core/auth/repository";

export function ApiKeyIssuanceGuide() {
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function switchAccount() {
    if (switching) return;
    setSwitching(true);
    setError(null);
    try {
      await signOutAndNavigate("/auth/sign-in?redirectTo=%2Fsettings%2Fapi-keys");
    } catch {
      setError("Unable to switch accounts. Please try again.");
      setSwitching(false);
    }
  }

  return (
    <section
      aria-labelledby="api-key-issuance-title"
      className="border-border bg-card mb-6 space-y-4 rounded-xl border p-5"
    >
      <div>
        <h2 id="api-key-issuance-title" className="text-foreground font-semibold">
          Create a key in an organization workspace
        </h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Platform administrators review and revoke keys here. Key creation requires a separate
          organization Owner or Admin account in workspace settings.
        </p>
      </div>
      <ol className="text-muted-foreground list-decimal space-y-2 pl-5 text-sm">
        <li>
          Confirm the{" "}
          <Link href="/admin/organizations" className="text-primary underline">
            organization
          </Link>{" "}
          is active and its{" "}
          <Link href="/admin/billing" className="text-primary underline">
            subscription
          </Link>{" "}
          allows workspace settings and API access.
        </li>
        <li>Sign out and sign in with that organization&apos;s Owner or Admin account.</li>
        <li>
          Select the intended organization, open Settings → API Keys, and create a named key. Copy
          the complete key when it is shown; the raw value is only displayed once.
        </li>
      </ol>
      <Button type="button" onClick={() => void switchAccount()} disabled={switching}>
        {switching ? "Switching account..." : "Sign out and switch account"}
      </Button>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <details className="text-muted-foreground text-sm">
        <summary className="text-foreground cursor-pointer font-medium">
          Use a key for status monitoring
        </summary>
        <div className="mt-3 space-y-2">
          <p>
            A monitoring key grants organization API access. Use a dedicated key and organization,
            with a subscription that remains eligible and an IP policy that allows the probes.
          </p>
          <p>
            Set the complete generated value as <code>STATUS_MONITORING_API_KEY</code> in the
            deployment environment and redeploy. The generated key already includes its{" "}
            <code>cf_</code> prefix.
          </p>
          <p>
            Configure the Public API component with auth header <code>X-API-Key</code> and auth
            value environment variable <code>STATUS_MONITORING_API_KEY</code>. Use the raw key
            without a <code>Bearer</code> prefix. A random string is not a registered ClientFlow
            key.
          </p>
        </div>
      </details>
    </section>
  );
}
