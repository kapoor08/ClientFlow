/**
 * Single source of truth for the bridge between the Electron preload and the
 * web app's renderer. Both sides MUST import this type:
 *
 *   - desktop/preload.ts implements it via contextBridge.exposeInMainWorld
 *   - hooks/use-electron.ts uses it to type window.electronAPI
 *
 * Keeping the contract here prevents drift across the IPC boundary.
 */
export interface ElectronAPI {
  /** The current OS platform. */
  platform: "darwin" | "win32" | "linux";

  /** Marker so the web app can branch its UI when running inside Electron. */
  isDesktop: true;

  /** Requests a confirmed HTTP(S) browser handoff. Cancellation is a no-op;
   * custom schemes (including mailto) and untrusted IPC senders are rejected. */
  openExternal: (url: string) => Promise<boolean>;

  /**
   * Kicks off the desktop sign-in flow: opens /desktop/login in the user's
   * system browser so Google OAuth runs in a non-embedded user agent. The
   * returned promise resolves after confirmation/handoff or cancellation;
   * the actual sign-in completes asynchronously and returns via the
   * clientflow:// deep link.
   */
  startDesktopLogin: () => Promise<boolean>;
}
