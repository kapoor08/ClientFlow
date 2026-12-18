"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { CONSENT_UPDATED_EVENT, hasConsent } from "@/lib/consent";

const Analytics = dynamic(
  () => import("./PostHogProvider").then((module) => module.PostHogProvider),
  { ssr: false },
);

/** Download the SDK only after consent, then keep its consent listener mounted. */
export function OptionalAnalytics() {
  const [requested, setRequested] = useState(false);
  useEffect(() => {
    const request = () => {
      if (hasConsent("analytics")) setRequested(true);
    };
    request();
    window.addEventListener(CONSENT_UPDATED_EVENT, request);
    return () => window.removeEventListener(CONSENT_UPDATED_EVENT, request);
  }, []);
  return requested ? <Analytics /> : null;
}
