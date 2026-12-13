"use client";
import { reportDiagnostic } from "@/server/observability/diagnostics";

import { useEffect, useState } from "react";
import { BellRing, BellOff, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  requestPushPermissionAndSubscribe,
  unsubscribeFromPushAndRemove,
} from "@/core/notifications/useCase";

export function PushEnableButton() {
  const [supported, setSupported] = useState(false);
  const [subscribed, setSubscribed] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!("Notification" in window) || !("serviceWorker" in navigator)) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Hydrate notification capability from browser-only APIs after the unsupported server placeholder.
    setSupported(true);

    // Register service worker
    navigator.serviceWorker
      .register("/sw.js")
      .catch((err) =>
        reportDiagnostic(
          "warn",
          "application.components.notifications.pushenablebutton",
          "SW registration failed:",
          err,
        ),
      );

    // Check current subscription state
    navigator.serviceWorker.ready.then((reg) => {
      reg.pushManager.getSubscription().then((sub) => {
        setSubscribed(!!sub);
      });
    });
  }, []);

  if (!supported) return null;

  const toggle = async () => {
    setLoading(true);
    try {
      if (subscribed) {
        await unsubscribeFromPushAndRemove();
        setSubscribed(false);
      } else {
        // Must call requestPermission synchronously within the user gesture
        const permission = await Notification.requestPermission();
        if (permission !== "granted") return;
        const endpoint = await requestPushPermissionAndSubscribe(true);
        setSubscribed(!!endpoint);
      }
    } catch (err) {
      reportDiagnostic(
        "error",
        "application.components.notifications.pushenablebutton",
        "Push toggle failed:",
        err,
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <Button
      variant={subscribed ? "default" : "outline"}
      size="sm"
      onClick={toggle}
      disabled={loading}
      className="cursor-pointer gap-2"
    >
      {loading ? (
        <Loader2 size={14} className="animate-spin" />
      ) : subscribed ? (
        <BellRing size={14} />
      ) : (
        <BellOff size={14} />
      )}
      {subscribed ? "Push enabled" : "Enable push notifications"}
    </Button>
  );
}
