"use client";
import { useState } from "react";
import { ThemeProvider } from "next-themes";
import posthog from "posthog-js";
import { TurnstileWidget } from "@/components/security/TurnstileWidget";
import { uploadToCloudinary } from "@/core/files/repository";
import { writeConsent } from "@/lib/consent";

export function Features({ nonce }: { nonce?: string }) {
  const [upload, setUpload] = useState("idle");
  return (
    <ThemeProvider nonce={nonce}>
      <TurnstileWidget />
      <button onClick={() => writeConsent({ analytics: true, marketing: false })}>
        Accept analytics
      </button>
      <button
        onClick={() => {
          // The real provider keeps bot filtering. This isolated test deliberately
          // sends one synthetic event from Chromium automation to exercise CSP.
          posthog.set_config({ opt_out_useragent_filter: true });
          posthog.capture("csp-browser-test", {}, { send_instantly: true });
        }}
      >
        Capture analytics
      </button>
      <button
        onClick={async () => {
          try {
            const result = await uploadToCloudinary(
              new File(["bounded fixture"], "fixture.txt", { type: "text/plain" }),
              {
                uploadIntentId: "csp-fixture",
                publicId: "fixture-key",
                uploadUrl: "/api/files/uploads/csp-fixture/content",
                folder: "fixture",
                resourceType: "raw",
                overwrite: false,
                maxBytes: 4194304,
                expiresAt: new Date(Date.now() + 60000).toISOString(),
              },
            );
            setUpload(result.publicId);
          } catch {
            setUpload("failed");
          }
        }}
      >
        Upload fixture
      </button>
      <output aria-label="Upload result">{upload}</output>
    </ThemeProvider>
  );
}
