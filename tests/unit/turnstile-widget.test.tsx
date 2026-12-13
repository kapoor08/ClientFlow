import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode, useState } from "react";
const mocks = vi.hoisted(() => ({ theme: "light" }));
vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: mocks.theme }) }));
import { TurnstileWidget } from "@/components/security/TurnstileWidget";
import {
  TURNSTILE_SCRIPT_TIMEOUT_MS,
  type TurnstileApi,
} from "@/components/security/turnstile-script";
type Options = Parameters<TurnstileApi["render"]>[1];
let options: Options[], api: TurnstileApi;
const scripts = () => [
  ...document.querySelectorAll<HTMLScriptElement>("script[data-clientflow-turnstile]"),
];
const input = () =>
  document.querySelector<HTMLInputElement>('input[name="cf-turnstile-response"]')!;
async function loaded() {
  window.turnstile = api;
  await act(async () => scripts()[0].dispatchEvent(new Event("load")));
}
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "test-site-key");
  mocks.theme = "light";
  options = [];
  api = {
    render: vi.fn((_element, opts) => {
      options.push(opts);
      return String(options.length - 1);
    }),
    reset: vi.fn(),
    remove: vi.fn(),
  };
});
afterEach(async () => {
  cleanup();
  for (const script of scripts()) {
    script.dispatchEvent(new Event("error"));
    script.remove();
  }
  await act(async () => {
    await Promise.resolve();
  });
  delete window.turnstile;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("CF-071 recoverable Turnstile loading and token lifecycle", () => {
  it("renders nothing and makes no script request without a site key", () => {
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", " ");
    const { container } = render(<TurnstileWidget />);
    expect(container).toBeEmptyDOMElement();
    expect(scripts()).toHaveLength(0);
  });
  it("shows named loading feedback and owns exactly one response field", async () => {
    const report = vi.fn();
    const { container } = render(
      <form>
        <TurnstileWidget onToken={report} />
      </form>,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Loading security verification");
    expect(scripts()).toHaveLength(1);
    await loaded();
    expect(screen.queryByRole("status")).toBeNull();
    expect(options[0]).toMatchObject({
      sitekey: "test-site-key",
      theme: "light",
      "response-field": false,
      retry: "never",
      "refresh-expired": "never",
    });
    act(() => options[0].callback?.("token"));
    expect(input()).toHaveValue("token");
    expect(report).toHaveBeenLastCalledWith("token");
    expect(new FormData(container.querySelector("form")!).getAll("cf-turnstile-response")).toEqual([
      "token",
    ]);
  });
  it("rejects script errors, exposes a non-submit retry and renders after a fresh load", async () => {
    const submit = vi.fn((event: React.FormEvent) => event.preventDefault());
    render(
      <form onSubmit={submit}>
        <TurnstileWidget />
      </form>,
    );
    const failed = scripts()[0];
    await act(async () => failed.dispatchEvent(new Event("error")));
    expect(screen.getByRole("alert")).toHaveTextContent("Unable to load security verification");
    expect(failed.isConnected).toBe(false);
    const retry = screen.getByRole("button", { name: "Retry security verification" });
    expect(retry).toHaveAttribute("type", "button");
    fireEvent.click(retry);
    expect(submit).not.toHaveBeenCalled();
    expect(scripts()).toHaveLength(1);
    expect(scripts()[0]).not.toBe(failed);
    await loaded();
    expect(api.render).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("times out a blocked script instead of waiting forever and recovers", async () => {
    vi.useFakeTimers();
    render(<TurnstileWidget />);
    await act(async () => vi.advanceTimersByTimeAsync(TURNSTILE_SCRIPT_TIMEOUT_MS));
    expect(screen.getByRole("alert")).toHaveTextContent("Unable to load");
    expect(scripts()).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Retry security verification" }));
    await loaded();
    expect(api.render).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("treats load without an initialized API as failure and permits retry", async () => {
    render(<TurnstileWidget />);
    await act(async () => scripts()[0].dispatchEvent(new Event("load")));
    expect(screen.getByRole("alert")).toHaveTextContent("Unable to load");
    fireEvent.click(screen.getByRole("button", { name: "Retry security verification" }));
    await loaded();
    expect(api.render).toHaveBeenCalledOnce();
  });
  it("does not treat a partial preloaded runtime as a successful load", async () => {
    window.turnstile = {} as TurnstileApi;
    render(<TurnstileWidget />);
    expect(scripts()).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent("Loading security verification");
    await loaded();
    expect(api.render).toHaveBeenCalledOnce();
  });
  it("recovers from a blocked append and from a widget render exception", async () => {
    vi.spyOn(document.head, "appendChild").mockImplementationOnce(() => {
      throw new Error("Blocked");
    });
    render(<TurnstileWidget />);
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Retry security verification" }));
    vi.mocked(api.render).mockImplementationOnce(() => {
      throw new Error("SDK render failed");
    });
    await loaded();
    expect(screen.getByRole("alert")).toHaveTextContent("Unable to load");
    fireEvent.click(screen.getByRole("button", { name: "Retry security verification" }));
    await waitFor(() => expect(options).toHaveLength(1));
    expect(scripts()).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it.each([
    "expired-callback",
    "error-callback",
    "timeout-callback",
    "unsupported-callback",
  ] as const)("invalidates hidden and parent tokens on %s", async (callback) => {
    const report = vi.fn();
    render(<TurnstileWidget onToken={report} />);
    await loaded();
    act(() => options[0].callback?.("old-token"));
    act(() => options[0][callback]?.());
    expect(input()).toHaveValue("");
    expect(report).toHaveBeenLastCalledWith("");
    expect(screen.getByRole("alert")).toBeInTheDocument();
    act(() => options[0].callback?.("late-old-token"));
    expect(input()).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "Retry security verification" }));
    await waitFor(() => expect(options).toHaveLength(2));
    expect(api.remove).toHaveBeenCalledWith("0");
    act(() => options[1].callback?.("new-token"));
    expect(input()).toHaveValue("new-token");
    expect(report).toHaveBeenLastCalledWith("new-token");
  });
  it("does not strand programmatic forms with an expired parent token", async () => {
    function Form() {
      const [token, setToken] = useState("");
      return (
        <form>
          <TurnstileWidget onToken={setToken} />
          <button disabled={!token}>Submit protected form</button>
        </form>
      );
    }
    render(<Form />);
    expect(screen.getByRole("button", { name: "Submit protected form" })).toBeDisabled();
    await loaded();
    act(() => options[0].callback?.("token"));
    expect(screen.getByRole("button", { name: "Submit protected form" })).toBeEnabled();
    act(() => options[0]["expired-callback"]?.());
    expect(screen.getByRole("button", { name: "Submit protected form" })).toBeDisabled();
  });
  it("keeps a shared pending script alive until its last consumer unmounts", async () => {
    function Page({ first = true }: { first?: boolean }) {
      return (
        <>
          {first && <TurnstileWidget key="first" />}
          <TurnstileWidget key="second" />
        </>
      );
    }
    const page = render(<Page />);
    const shared = scripts()[0];
    expect(scripts()).toHaveLength(1);
    page.rerender(<Page first={false} />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(shared.isConnected).toBe(true);
    await loaded();
    expect(api.render).toHaveBeenCalledOnce();
    page.unmount();
    expect(api.remove).toHaveBeenCalledWith("0");
    act(() => options[0].callback?.("late"));
  });
  it("shares retries between multiple failed consumers", async () => {
    render(
      <>
        <TurnstileWidget />
        <TurnstileWidget />
      </>,
    );
    await act(async () => scripts()[0].dispatchEvent(new Event("error")));
    expect(screen.getAllByRole("alert")).toHaveLength(2);
    for (const button of screen.getAllByRole("button", { name: "Retry security verification" }))
      fireEvent.click(button);
    expect(scripts()).toHaveLength(1);
    await loaded();
    expect(api.render).toHaveBeenCalledTimes(2);
  });
  it("cleans an abandoned attempt and ignores stale script events", async () => {
    const page = render(<TurnstileWidget />);
    const stale = scripts()[0];
    page.unmount();
    await act(async () => {
      await Promise.resolve();
    });
    expect(stale.isConnected).toBe(false);
    window.turnstile = api;
    await act(async () => stale.dispatchEvent(new Event("load")));
    expect(api.render).not.toHaveBeenCalled();
  });
  it("deduplicates loading and widget creation under Strict Mode", async () => {
    render(
      <StrictMode>
        <TurnstileWidget />
      </StrictMode>,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(scripts()).toHaveLength(1);
    await loaded();
    expect(api.render).toHaveBeenCalledOnce();
  });
  it("uses the latest inline callback without tearing down a healthy widget", async () => {
    const first = vi.fn(),
      second = vi.fn();
    const page = render(<TurnstileWidget onToken={(token) => first(token)} />);
    await loaded();
    page.rerender(<TurnstileWidget onToken={(token) => second(token)} />);
    act(() => options[0].callback?.("token"));
    expect(second).toHaveBeenLastCalledWith("token");
    expect(first).not.toHaveBeenCalledWith("token");
    expect(api.render).toHaveBeenCalledOnce();
    expect(api.remove).not.toHaveBeenCalled();
  });
  it("retires tokens and widget callbacks on theme changes and supports custom field names", async () => {
    const report = vi.fn();
    const page = render(<TurnstileWidget name="captcha" onToken={report} />);
    await loaded();
    act(() => options[0].callback?.("light-token"));
    mocks.theme = "dark";
    page.rerender(<TurnstileWidget name="captcha" onToken={report} />);
    await waitFor(() => expect(options).toHaveLength(2));
    expect(options[1].theme).toBe("dark");
    expect(report).toHaveBeenLastCalledWith("");
    expect(document.querySelector('input[name="captcha"]')).toHaveValue("");
    act(() => options[0].callback?.("retired-token"));
    expect(document.querySelector('input[name="captcha"]')).toHaveValue("");
  });
});
