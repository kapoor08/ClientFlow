// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  windows: [] as Array<{
    options: Record<string, unknown>;
    loadURL: ReturnType<typeof vi.fn>;
    popup?: (details: { url: string }) => { action: string };
    events: Map<string, (event: unknown) => void>;
    sequence: string[];
    contents?: {
      mainFrame: { url: string };
      getURL: ReturnType<typeof vi.fn>;
      isDestroyed: ReturnType<typeof vi.fn>;
    };
  }>,
  appEvents: new Map<string, (...args: unknown[]) => void>(),
  external: vi.fn(),
  confirm: vi.fn(),
  ipc: new Map<string, (...args: unknown[]) => unknown>(),
}));
vi.mock("electron", () => ({
  app: {
    requestSingleInstanceLock: () => true,
    quit: vi.fn(),
    whenReady: () => Promise.resolve(),
    setAsDefaultProtocolClient: vi.fn(),
    on: (event: string, callback: (...args: unknown[]) => void) =>
      mocks.appEvents.set(event, callback),
  },
  BrowserWindow: class {
    constructor(options: Record<string, unknown>) {
      const state: (typeof mocks.windows)[number] = {
        options,
        loadURL: vi.fn().mockImplementation(async () => {
          state.sequence.push("load");
        }),
        events: new Map(),
        sequence: [],
      };
      mocks.windows.push(state);
      const current = {
        mainFrame: {
          url:
            process.env.ELECTRON_ENV === "development"
              ? "http://localhost:3000/"
              : "https://client-flow.in/",
        },
        getURL: vi.fn(() => current.mainFrame.url),
        isDestroyed: vi.fn(() => false),
      };
      state.contents = current;
      return Object.assign(this, {
        isDestroyed: () => false,
        loadURL: state.loadURL,
        on: vi.fn(),
        isMinimized: () => false,
        focus: vi.fn(),
        restore: vi.fn(),
        show: vi.fn(),
        isVisible: () => true,
        webContents: Object.assign(current, {
          loadURL: state.loadURL,
          once: vi.fn(),
          on: (event: string, callback: (event: unknown) => void) => {
            state.sequence.push(event);
            state.events.set(event, callback);
          },
          setWindowOpenHandler: (callback: typeof state.popup) => {
            state.sequence.push("popup");
            state.popup = callback;
          },
        }),
      });
    }
    static getAllWindows() {
      return mocks.windows;
    }
  },
  shell: { openExternal: mocks.external },
  ipcMain: {
    handle: (name: string, callback: (...args: unknown[]) => unknown) =>
      mocks.ipc.set(name, callback),
  },
  dialog: { showMessageBox: mocks.confirm },
  nativeTheme: { shouldUseDarkColors: false },
}));
beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.useFakeTimers();
  mocks.windows.length = 0;
  mocks.appEvents.clear();
  mocks.ipc.clear();
  mocks.external.mockResolvedValue(undefined);
  mocks.confirm.mockResolvedValue({ response: 0 });
  vi.stubEnv("ELECTRON_ENV", "production");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});
async function launch() {
  await import("../../desktop/main");
  await Promise.resolve();
  return mocks.windows[0];
}
describe("CF-076 actual Electron startup wiring", () => {
  it("CF-077 requires native confirmation for a trusted IPC request, with cancel as the default", async () => {
    const window = await launch();
    const contents = window.contents!;
    await mocks.ipc.get("open-external")!(
      { sender: contents, senderFrame: contents.mainFrame },
      "https://example.test/path?token=private",
    );
    expect(mocks.confirm).toHaveBeenCalledOnce();
    expect(mocks.confirm.mock.calls[0][1]).toMatchObject({
      detail: "https://example.test",
      defaultId: 1,
      cancelId: 1,
      buttons: ["Open browser", "Cancel"],
    });
    expect(JSON.stringify(mocks.confirm.mock.calls[0][1])).not.toContain("private");
    expect(mocks.external).toHaveBeenCalledExactlyOnceWith(
      "https://example.test/path?token=private",
    );
  });
  it.each([
    "mailto:user@example.test",
    "file:///C:/secret",
    "javascript:alert(1)",
    "clientflow://auth",
    "https://user@example.test/",
    "https://[bad/",
    null,
    42,
  ])("CF-077 rejects forbidden IPC URLs without prompting: %s", async (url) => {
    const window = await launch();
    const contents = window.contents!;
    await mocks.ipc.get("open-external")!(
      { sender: contents, senderFrame: contents.mainFrame },
      url,
    );
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.external).not.toHaveBeenCalled();
  });
  it.each(["open-external", "start-desktop-login"])(
    "CF-077 rejects wrong-window and subframe calls to %s",
    async (channel) => {
      const window = await launch();
      const contents = window.contents!;
      await mocks.ipc.get(channel)!(
        { sender: {}, senderFrame: contents.mainFrame },
        "https://example.test/",
      );
      await mocks.ipc.get(channel)!(
        { sender: contents, senderFrame: { ...contents.mainFrame } },
        "https://example.test/",
      );
      contents.mainFrame.url = "https://client-flow.in.evil.test/";
      await mocks.ipc.get(channel)!(
        { sender: contents, senderFrame: contents.mainFrame },
        "https://example.test/",
      );
      expect(mocks.confirm).not.toHaveBeenCalled();
      expect(mocks.external).not.toHaveBeenCalled();
    },
  );
  it.each(["open-external", "start-desktop-login"])(
    "CF-077 cancellation never invokes the OS for %s",
    async (channel) => {
      const window = await launch();
      const contents = window.contents!;
      mocks.confirm.mockResolvedValueOnce({ response: 1 });
      await mocks.ipc.get(channel)!(
        { sender: contents, senderFrame: contents.mainFrame },
        "https://example.test/",
      );
      expect(mocks.confirm).toHaveBeenCalledOnce();
      expect(mocks.external).not.toHaveBeenCalled();
    },
  );
  it("CF-077 desktop login uses the same confirmation policy and the main-generated nonce URL", async () => {
    const window = await launch();
    const contents = window.contents!;
    await mocks.ipc.get("start-desktop-login")!(
      { sender: contents, senderFrame: contents.mainFrame },
      "https://evil.test/",
    );
    expect(mocks.confirm.mock.calls[0][1].detail).toBe("https://client-flow.in");
    expect(mocks.external.mock.calls[0][0]).toMatch(
      /^https:\/\/client-flow\.in\/desktop\/login\?nonce=[a-f0-9]{32}$/,
    );
  });
  it("installs guards before loading the production application and secures the only window", async () => {
    const window = await launch();
    expect(window.sequence).toEqual(["popup", "will-navigate", "will-redirect", "load"]);
    expect(window.loadURL).toHaveBeenCalledWith("https://client-flow.in/");
    expect(window.options.webPreferences).toMatchObject({
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      nodeIntegrationInWorker: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
    });
    expect(window.popup!({ url: "https://client-flow.in/dashboard" })).toEqual({ action: "deny" });
    expect(mocks.windows).toHaveLength(1);
    expect(window.loadURL).toHaveBeenLastCalledWith("https://client-flow.in/dashboard");
  });
  it("prevents a modern Electron redirect event from loading a prefix lookalike", async () => {
    const window = await launch();
    const event = {
      url: "https://client-flow.in.evil.test/",
      isMainFrame: true,
      preventDefault: vi.fn(),
    };
    window.events.get("will-redirect")!(event);
    await Promise.resolve();
    await Promise.resolve();
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(window.loadURL).toHaveBeenCalledTimes(1);
    expect(mocks.external).toHaveBeenCalledExactlyOnceWith(event.url);
  });
  it("routes internal deep-link paths through the same origin policy", async () => {
    const window = await launch();
    const event = { preventDefault: vi.fn() };
    mocks.appEvents.get("open-url")!(event, "clientflow://open?path=%2F%2Fevil.test");
    expect(window.loadURL).toHaveBeenLastCalledWith("https://client-flow.in/");
    expect(mocks.external).not.toHaveBeenCalled();
  });
  it("loads only the configured development origin when the development flag is set", async () => {
    vi.stubEnv("ELECTRON_ENV", "development");
    const window = await launch();
    expect(window.loadURL).toHaveBeenCalledWith("http://localhost:3000/");
    const event = { url: "http://localhost:30001/", isMainFrame: true, preventDefault: vi.fn() };
    window.events.get("will-navigate")!(event);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(window.loadURL).toHaveBeenCalledTimes(1);
  });
});
