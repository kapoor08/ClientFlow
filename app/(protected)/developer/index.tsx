"use client";

import { Code2, Key, AlertCircle } from "lucide-react";
import { parseAsString, useQueryState } from "nuqs";
import { cn } from "@/utils/cn";
import { API_SECTIONS, ApiDocsSidebar, ApiSection } from "@/components/developer";

// ─── Error codes table ────────────────────────────────────────────────────────

const ERROR_CODES = [
  { code: "400", label: "Bad Request", description: "Missing or invalid request parameters." },
  { code: "401", label: "Unauthorized", description: "Missing or invalid API key." },
  { code: "403", label: "Forbidden", description: "Valid key but insufficient permissions." },
  { code: "404", label: "Not Found", description: "The requested resource does not exist." },
  { code: "409", label: "Conflict", description: "Resource already exists or state conflict." },
  {
    code: "429",
    label: "Too Many Requests",
    description: "Per-key or shared IP rate limit exceeded.",
  },
  { code: "500", label: "Server Error", description: "An unexpected error occurred on our end." },
];

// ─── Page ─────────────────────────────────────────────────────────────────────

const ApiDocsPage = () => {
  const [activeSection, setActiveSection] = useQueryState(
    "section",
    parseAsString.withDefault("authentication"),
  );

  const baseUrl = typeof window !== "undefined" ? window.location.origin : "https://your-app.com";

  return (
    <div className="flex gap-8">
      {/* Sidebar */}
      <ApiDocsSidebar
        sections={API_SECTIONS}
        activeSection={activeSection}
        onSelect={setActiveSection}
      />

      {/* Content */}
      <div className="min-w-0 flex-1">
        {/* Header */}
        <div className="mb-6">
          <div className="mb-1 flex items-center gap-2">
            <Code2 size={20} className="text-muted-foreground" />
            <h1 className="font-display text-foreground text-2xl font-semibold">API Reference</h1>
          </div>
          <p className="text-muted-foreground text-sm">
            The ClientFlow REST API lets you manage your workspace programmatically.
          </p>
        </div>

        {/* Auth info */}
        <div className="rounded-card border-border bg-card shadow-cf-1 mb-4 border p-4">
          <div className="mb-3 flex items-center gap-2">
            <Key size={14} className="text-muted-foreground" />
            <p className="text-foreground text-sm font-semibold">Authentication</p>
          </div>

          <p className="text-muted-foreground mb-2 text-xs">
            Include your API key in the{" "}
            <code className="bg-secondary rounded px-1 py-0.5 font-mono">Authorization</code> header
            as a Bearer token. Keys can be created in <strong>Settings → API Keys</strong>.
          </p>

          <div className="border-border bg-secondary/50 text-foreground mb-3 flex items-center gap-2 rounded-md border px-3 py-2 font-mono text-xs">
            <span className="flex-1">Authorization: Bearer cf_your_api_key_here</span>
          </div>

          <p className="text-muted-foreground mb-3 text-xs">
            Base URL: <code className="bg-secondary rounded px-1 py-0.5 font-mono">{baseUrl}</code>
          </p>

          <p className="text-muted-foreground mb-2 text-xs font-semibold tracking-wide uppercase">
            Example Request
          </p>
          <pre className="bg-secondary text-foreground overflow-x-auto rounded-lg p-3 font-mono text-xs leading-relaxed">{`curl -X GET "${baseUrl}/api/clients" \\
  -H "Authorization: Bearer cf_your_api_key_here" \\
  -H "Content-Type: application/json"`}</pre>
        </div>

        {/* Error codes */}
        <div className="rounded-card border-border bg-card shadow-cf-1 mb-6 border">
          <div className="border-border flex items-center gap-2 border-b px-4 py-3">
            <AlertCircle size={14} className="text-muted-foreground" />
            <p className="text-foreground text-sm font-semibold">Error Codes</p>
          </div>
          <table className="w-full text-xs">
            <tbody>
              {ERROR_CODES.map((e, i) => (
                <tr
                  key={e.code}
                  className={i < ERROR_CODES.length - 1 ? "border-border border-b" : ""}
                >
                  <td className="w-12 px-4 py-2.5">
                    <code className="text-foreground font-mono font-semibold">{e.code}</code>
                  </td>
                  <td className="text-muted-foreground w-36 px-4 py-2.5 font-medium">{e.label}</td>
                  <td className="text-muted-foreground px-4 py-2.5">{e.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Mobile section selector */}
        <div className="border-border bg-secondary/50 mb-4 flex gap-1 overflow-x-auto rounded-lg border p-1 md:hidden">
          {API_SECTIONS.map((s) => (
            <button
              key={s.id}
              onClick={() => setActiveSection(s.id)}
              className={cn(
                "shrink-0 cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                activeSection === s.id
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {s.title}
            </button>
          ))}
        </div>

        {/* Section content */}
        {API_SECTIONS.filter((s) => s.id === activeSection).map((section) => (
          <ApiSection key={section.id} section={section} />
        ))}

        {/* Rate limits note */}
        <div className="rounded-card border-border bg-card shadow-cf-1 mt-6 border p-4">
          <p className="text-foreground mb-1 text-sm font-semibold">Rate Limits</p>
          <p className="text-muted-foreground text-xs">
            Public v1 requests are limited to <strong>1,000 requests per minute</strong> per API
            key, with a shared safety limit of <strong>10,000 requests per minute per IP</strong>.
            Exceeding either limit returns a{" "}
            <code className="bg-secondary rounded px-1 py-0.5 font-mono">
              429 Too Many Requests
            </code>{" "}
            response. Check <code>X-RateLimit-Scope</code> to identify the limit and wait for the
            number of seconds in <code>Retry-After</code> before retrying. Quota reset timestamps in{" "}
            <code>X-RateLimit-Reset</code> use Unix milliseconds. Contact support if you need a
            higher limit.
          </p>
        </div>
      </div>
    </div>
  );
};

export default ApiDocsPage;
