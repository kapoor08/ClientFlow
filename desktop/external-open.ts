import type { IpcMainInvokeEvent, WebContents } from "electron";
import type { createDesktopNavigationPolicy } from "./navigation-policy";
type Policy = ReturnType<typeof createDesktopNavigationPolicy>;

/** The requester must be the live main frame of this exact app window. */
export function isTrustedDesktopSender(
  event: IpcMainInvokeEvent,
  contents: WebContents,
  policy: Policy,
): boolean {
  try {
    const frame = event.senderFrame;
    return (
      !contents.isDestroyed() &&
      event.sender === contents &&
      !!frame &&
      frame === contents.mainFrame &&
      !!policy.trustedURL(frame.url) &&
      !!policy.trustedURL(contents.getURL())
    );
  } catch {
    return false;
  }
}

/** One broker per window. Confirmation is native, defaults to cancel, and is
 * never inferred from renderer-supplied userGesture flags or redirect events. */
export function createExternalOpener(options: {
  policy: Policy;
  canOpen: () => boolean;
  confirm: (origin: string) => Promise<boolean>;
  open: (url: string) => Promise<unknown>;
}) {
  let pending = false;
  return async function openExternal(value: unknown): Promise<boolean> {
    const url = options.policy.externalWebURL(value);
    if (!url || pending) return false;
    try {
      if (!options.canOpen()) return false;
      pending = true;
      // Only show the canonical origin. OAuth query parameters can be secrets.
      if (!(await options.confirm(new URL(url).origin)) || !options.canOpen()) return false;
      await options.open(url);
      return true;
    } catch {
      return false;
    } finally {
      pending = false;
    }
  };
}
