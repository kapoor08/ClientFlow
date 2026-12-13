import type { WebContents } from "electron";
import type { createDesktopNavigationPolicy } from "./navigation-policy";

/** Install before the first load. Every popup is denied: same-origin links
 * reuse the secured main window rather than creating a second renderer. */
export function installNavigationGuards(
  contents: WebContents,
  policy: ReturnType<typeof createDesktopNavigationPolicy>,
  openExternal: (url: unknown) => Promise<boolean>,
) {
  function openWebURL(value: string) {
    void openExternal(value).catch(() => {
      /* No raw URL/provider-error logging. */
    });
  }
  contents.setWindowOpenHandler(({ url }) => {
    const trusted = policy.trustedURL(url);
    if (trusted) void contents.loadURL(trusted).catch(() => {});
    else openWebURL(url);
    return { action: "deny" };
  });
  contents.on("will-navigate", (event) => {
    if (!policy.trustedURL(event.url)) {
      event.preventDefault();
      openWebURL(event.url);
    }
  });
  contents.on("will-redirect", (event) => {
    // Embedded authentication/payment/challenge frames have their own web
    // origins and CSP. They must not trigger a browser handoff or acquire
    // main-window trust because they redirect.
    if (!event.isMainFrame) return;
    if (!policy.trustedURL(event.url)) {
      event.preventDefault();
      openWebURL(event.url);
    }
  });
}
