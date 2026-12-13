"use client";

import { workspaceFetch } from "@/core/infrastructure/workspace-fetch";

import { useState } from "react";
import { Shield, Loader2, Check, ExternalLink, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { parseStoredSsoConfig, OIDC_ONLY_MESSAGE, type SsoConfig } from "@/schemas/sso";

const DEFAULT_CONFIG: SsoConfig = {
  enabled: false,
  providerType: "oidc",
  discoveryUrl: "",
  clientId: "",
  clientSecret: "",
};

export default function SsoPage() {
  const qc = useQueryClient();
  const [config, setConfig] = useState<SsoConfig>(DEFAULT_CONFIG);
  const [initialized, setInitialized] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const {
    data: ssoData,
    isPending: loadingSettings,
    isError: settingsFailed,
  } = useQuery<{ ssoConfig: Record<string, unknown> | null; callbackUrl: string }>({
    queryKey: ["sso-config"],
    queryFn: async ({ signal }) => {
      const response = await workspaceFetch("/api/settings/sso", { signal });
      if (!response.ok) throw new Error("Could not load SSO settings.");
      return response.json();
    },
  });

  // Hydrate local state once when remote config loads
  if (ssoData?.ssoConfig && !initialized) {
    const stored = parseStoredSsoConfig(ssoData.ssoConfig);
    if (stored.success) setConfig(stored.data);
    else
      setError(
        `${OIDC_ONLY_MESSAGE} The saved configuration could not be loaded. Replace it with a valid OIDC configuration before enabling SSO.`,
      );
    setInitialized(true);
  }

  // We'll use the mutation for save
  const saveMutation = useMutation({
    mutationFn: async () => {
      const res = await workspaceFetch("/api/settings/sso", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ssoConfig: config }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error((d as { error?: string }).error ?? "Save failed.");
      }
      return res.json();
    },
    onSuccess: () => {
      setError(null);
      qc.invalidateQueries({ queryKey: ["sso-config"] });
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
      toast.success("SSO configuration saved.");
    },
    onError: (err) => {
      const message = err instanceof Error ? err.message : "Save failed.";
      setError(message);
      toast.error(message);
    },
  });

  function update<K extends keyof SsoConfig>(key: K, value: SsoConfig[K]) {
    setConfig((prev) => ({ ...prev, [key]: value }));
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-foreground text-2xl font-semibold">Single Sign-On</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Configure OpenID Connect (OIDC) single sign-on for your organization.
        </p>
      </div>

      {/* Enterprise notice */}
      <div className="rounded-card border-info/30 bg-info/5 border p-4">
        <div className="flex items-start gap-3">
          <Info size={15} className="text-info mt-0.5 shrink-0" />
          <div>
            <p className="text-foreground text-sm font-medium">Enterprise Feature</p>
            <p className="text-muted-foreground mt-1 text-xs">
              Enabling SSO requires provider verification for workspace data access, including
              existing sessions. Members can use /auth/sso/enroll to link and verify their identity.
              Changes to the provider URL or client ID require verification again.
            </p>
          </div>
        </div>
      </div>

      {settingsFailed && (
        <p role="alert">Could not load SSO settings. Reload this page before saving.</p>
      )}
      {error && (
        <div
          role="alert"
          className="rounded-card border-danger/20 bg-danger/5 text-danger border px-4 py-3 text-sm"
        >
          {error}
        </div>
      )}

      {/* Config form */}
      <div className="rounded-card border-border bg-card shadow-cf-1 space-y-5 border p-6">
        <div className="mb-2 flex items-center gap-2">
          <Shield size={16} className="text-muted-foreground" />
          <h2 className="text-foreground text-sm font-semibold">SSO Configuration</h2>
        </div>

        {/* Enable toggle */}
        <div className="border-border flex items-center justify-between rounded-lg border p-3">
          <div>
            <p className="text-foreground text-sm font-medium">Enable SSO</p>
            <p className="text-muted-foreground text-xs">
              Require organization members to sign in via SSO.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="Require SSO for this workspace"
            aria-checked={config.enabled}
            onClick={() => update("enabled", !config.enabled)}
            className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${config.enabled ? "bg-primary" : "bg-secondary"}`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${config.enabled ? "translate-x-4.5" : "translate-x-0.5"}`}
            />
          </button>
        </div>

        {/* Supported protocol */}
        <div className="space-y-2">
          <Label>Protocol</Label>
          <p className="text-sm">OpenID Connect (OIDC)</p>
          <p className="text-muted-foreground text-xs">
            SAML is not supported. Use your provider&apos;s OIDC discovery URL and client
            credentials.
          </p>
        </div>

        <div className="space-y-2">
          <Label htmlFor="discovery-url">Discovery / Well-Known URL</Label>
          <Input
            id="discovery-url"
            value={config.discoveryUrl}
            onChange={(e) => update("discoveryUrl", e.target.value)}
            placeholder="https://your-provider/.well-known/openid-configuration"
          />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="client-id">Client ID</Label>
            <Input
              id="client-id"
              value={config.clientId}
              onChange={(e) => update("clientId", e.target.value)}
              placeholder="your-client-id"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="client-secret">Client Secret</Label>
            <Input
              id="client-secret"
              type="password"
              value={config.clientSecret}
              onChange={(e) => update("clientSecret", e.target.value)}
              placeholder="your-client-secret"
            />
          </div>
        </div>

        {/* Callback URL display */}
        <div className="space-y-2">
          <Label>Callback URL (for your Identity Provider)</Label>
          <div className="border-border bg-secondary/50 text-muted-foreground flex items-center gap-2 rounded-md border px-3 py-2 font-mono text-xs">
            <span className="flex-1 truncate">
              {ssoData?.callbackUrl ?? "Loading callback URL…"}
            </span>
            <ExternalLink size={12} />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button
            onClick={() => saveMutation.mutate()}
            disabled={saveMutation.isPending || loadingSettings || settingsFailed}
            className="cursor-pointer"
          >
            {saveMutation.isPending ? (
              <>
                <Loader2 size={14} className="mr-1.5 animate-spin" /> Saving…
              </>
            ) : saved ? (
              <>
                <Check size={14} className="mr-1.5" /> Saved
              </>
            ) : (
              "Save Configuration"
            )}
          </Button>

          {config.enabled && config.clientId && config.discoveryUrl && (
            <a
              href="/auth/sso"
              className="border-border bg-card text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 rounded-md border px-3 py-2 text-sm transition-colors"
              target="_blank"
              rel="noopener noreferrer"
            >
              <ExternalLink size={13} />
              Test SSO Login
            </a>
          )}
        </div>

        {config.enabled && (
          <div className="border-success/30 bg-success/5 flex items-center gap-2 rounded-lg border px-3 py-2">
            <span className="bg-success h-2 w-2 rounded-full" />
            <span className="text-success text-xs font-medium">
              SSO enforcement active - workspace access requires provider verification
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
