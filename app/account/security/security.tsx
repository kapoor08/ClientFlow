"use client";
import { useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { MfaSection } from "@/components/security/MfaSection";
import { SessionsSection } from "@/components/security/SessionsSection";
import { useSessions } from "@/core/security/useCase";
import { authClient } from "@/utils/auth-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { navigateDocument } from "@/core/infrastructure/document-navigation";
const subscribeHydration = () => () => {};
const hydratedSnapshot = () => true;
const serverSnapshot = () => false;

export default function AccountSecurity({
  name,
  email,
  enabled,
  verified,
}: {
  name: string;
  email: string;
  enabled: boolean;
  verified: boolean;
}) {
  const router = useRouter();
  const hydrated = useSyncExternalStore(subscribeHydration, hydratedSnapshot, serverSnapshot);
  const sessions = useSessions();
  const [backup, setBackup] = useState(false);
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function verify(event: React.FormEvent) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError("");
    try {
      const result = backup
        ? await authClient.twoFactor.verifyBackupCode({ code })
        : await authClient.twoFactor.verifyTotp({ code });
      if (result.error) {
        setError("Verification failed. Check your code or try a saved backup code.");
        return;
      }
      navigateDocument("/admin");
    } catch {
      setError("Unable to verify. Try again shortly.");
    } finally {
      setCode("");
      setPending(false);
    }
  }
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Account security</h1>
        <p>
          {name} · {email}
        </p>
      </div>
      <p role="status">
        {verified
          ? "This session is verified for platform administration."
          : "Platform administration requires MFA enrollment and verification for this session. Your account security controls remain available."}
      </p>
      {hydrated ? (
        <MfaSection mfaEnabled={enabled} required onChanged={() => router.refresh()} />
      ) : (
        <p role="status">Loading security controls…</p>
      )}
      {hydrated && enabled && !verified && (
        <form onSubmit={verify} className="space-y-3 rounded-lg border p-4">
          <h2 className="text-lg font-medium">Verify this session</h2>
          <Label htmlFor="admin-mfa-code">{backup ? "Backup code" : "Authenticator code"}</Label>
          <Input
            id="admin-mfa-code"
            value={code}
            onChange={(event) => setCode(event.target.value)}
            autoComplete="one-time-code"
            maxLength={backup ? 100 : 6}
            disabled={pending}
          />
          {error && <p role="alert">{error}</p>}
          <Button disabled={pending || !code.trim()} type="submit">
            {pending ? "Verifying…" : "Verify session"}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => {
              setBackup(!backup);
              setCode("");
              setError("");
            }}
          >
            {backup ? "Use authenticator" : "Use a backup code"}
          </Button>
        </form>
      )}
      <p>
        Save your one-time backup codes offline. If both your authenticator and backup codes are
        lost, follow the operator identity-verification recovery procedure; password reset alone
        does not remove MFA.
      </p>
      <SessionsSection sessions={sessions.data?.sessions ?? []} isLoading={sessions.isLoading} />
    </div>
  );
}
