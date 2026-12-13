"use client";

import { workspaceFetch } from "@/core/infrastructure/workspace-fetch";

import { useState, useEffect } from "react";
import { Shield, Loader2, Check } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { SESSION_TIMEOUT_OPTIONS } from "@/constants/security";

export function SecurityPoliciesSection() {
  const qc = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [timeoutHours, setTimeoutHours] = useState<string>("");
  const [ipInput, setIpInput] = useState("");
  const [ipList, setIpList] = useState<string[]>([]);
  const [initialized, setInitialized] = useState(false);

  const { data: policiesData } = useQuery<{
    sessionTimeoutHours: number | null;
    ipAllowlist: string[];
  }>({
    queryKey: ["security-policies"],
    queryFn: ({ signal }) =>
      workspaceFetch("/api/settings/security-policies", { signal }).then((r) => r.json()),
  });

  useEffect(() => {
    if (policiesData && !initialized) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Initialize the editable policy draft once the asynchronous workspace query resolves.
      setTimeoutHours(
        policiesData.sessionTimeoutHours ? String(policiesData.sessionTimeoutHours) : "",
      );
      setIpList(policiesData.ipAllowlist ?? []);
      setInitialized(true);
    }
  }, [policiesData, initialized]);

  function addIp() {
    const trimmed = ipInput.trim();
    if (!trimmed || ipList.includes(trimmed)) return;
    setIpList((prev) => [...prev, trimmed]);
    setIpInput("");
  }

  async function handleSave() {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const res = await workspaceFetch("/api/settings/security-policies", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionTimeoutHours: timeoutHours ? Number(timeoutHours) : null,
          ipAllowlist: ipList.length > 0 ? ipList : null,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error((d as { error?: string }).error ?? "Save failed.");
      }
      qc.invalidateQueries({ queryKey: ["security-policies"] });
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
      toast.success("Security policies saved.");
    } catch (e) {
      const message = e instanceof Error ? e.message : "Save failed.";
      setError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rounded-card border-border bg-card shadow-cf-1 mb-6 border p-5">
      <div className="mb-4 flex items-center gap-2">
        <Shield size={16} className="text-muted-foreground" />
        <h2 className="text-foreground text-sm font-semibold">Security Policies</h2>
      </div>

      {error && (
        <div className="rounded-card border-danger/20 bg-danger/5 text-danger mb-4 border px-4 py-2 text-sm">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        {/* Session timeout */}
        <div className="space-y-2">
          <Label htmlFor="session-timeout">Session Timeout</Label>
          <p className="text-muted-foreground text-xs">
            Auto sign-out members after this period of inactivity.
          </p>
          <Select
            value={timeoutHours || "none"}
            onValueChange={(val) => setTimeoutHours(val === "none" ? "" : val)}
          >
            <SelectTrigger id="session-timeout" className="w-full cursor-pointer">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SESSION_TIMEOUT_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value} className="cursor-pointer">
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* IP allowlist */}
        <div className="space-y-2">
          <Label>IP Allowlist</Label>
          <p className="text-muted-foreground text-xs">
            Restrict access to these IP addresses or CIDR ranges. Leave empty to allow all IPs.
          </p>
          <div className="flex gap-2">
            <Input
              value={ipInput}
              onChange={(e) => setIpInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addIp()}
              placeholder="192.168.1.0/24"
              className="flex-1"
            />
            <Button
              variant="outline"
              size="sm"
              onClick={addIp}
              disabled={!ipInput.trim()}
              className="cursor-pointer"
            >
              Add
            </Button>
          </div>
          {ipList.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {ipList.map((ip) => (
                <span
                  key={ip}
                  className="rounded-pill bg-secondary text-foreground flex items-center gap-1 px-2.5 py-1 font-mono text-xs"
                >
                  {ip}
                  <button
                    onClick={() => setIpList((prev) => prev.filter((i) => i !== ip))}
                    className="text-muted-foreground hover:text-danger ml-1 cursor-pointer"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="border-border mt-5 border-t pt-4">
        <Button onClick={handleSave} disabled={saving} className="cursor-pointer" size="sm">
          {saving ? (
            <>
              <Loader2 size={13} className="mr-1.5 animate-spin" /> Saving…
            </>
          ) : saved ? (
            <>
              <Check size={13} className="mr-1.5" /> Saved
            </>
          ) : (
            "Save Policies"
          )}
        </Button>
      </div>
    </div>
  );
}
