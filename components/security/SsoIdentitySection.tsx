"use client";

import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useState } from "react";
import { signOutAndNavigate } from "@/core/auth/repository";

export function SsoIdentitySection() {
  const linked = useSearchParams().get("sso") === "linked";
  const [error, setError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  return (
    <section className="rounded-card border-border bg-card mb-6 border p-4">
      <h3 className="font-medium">Link your SSO identity</h3>
      {linked && (
        <p role="status" className="text-success mt-2 text-sm">
          Your SSO identity is linked.
        </p>
      )}
      <p className="text-muted-foreground mt-1 mb-3 text-sm">
        After signing in to ClientFlow, link your identity from this workspace&apos;s provider. Your
        provider must verify the same email address. Sign in again first if your session started
        more than five minutes ago. Linking lets this provider authenticate your account.
      </p>
      <form action="/api/auth/sso/initiate" method="post">
        <Button type="submit" variant="outline">
          Link or verify SSO identity
        </Button>
      </form>
      <Button
        className="mt-3"
        variant="ghost"
        disabled={signingOut}
        onClick={async () => {
          setSigningOut(true);
          setError(null);
          try {
            await signOutAndNavigate("/auth/sign-in?redirectTo=%2Fauth%2Fsso%2Fenroll");
          } catch {
            setError("Could not sign out. Please try again.");
            setSigningOut(false);
          }
        }}
      >
        Sign out to sign in again
      </Button>
      {error && (
        <p role="alert" className="text-danger mt-2 text-sm">
          {error}
        </p>
      )}
    </section>
  );
}
