import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useDesktopScrollTrigger } from "@/hooks/use-desktop-scroll-trigger";

const mocks = vi.hoisted(() => ({ register: vi.fn(), plugin: { refresh: vi.fn() } }));
vi.mock("gsap", () => ({ default: { registerPlugin: mocks.register } }));
vi.mock("gsap/ScrollTrigger", () => ({ ScrollTrigger: mocks.plugin }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("does not initialize the scroll plugin on a compact or reduced-motion viewport", async () => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  const { result } = renderHook(useDesktopScrollTrigger);
  await act(async () => {
    await Promise.resolve();
  });
  expect(result.current).toBeNull();
  expect(mocks.register).not.toHaveBeenCalled();
});

it("loads desktop motion when the viewport becomes eligible", async () => {
  let notify = () => {};
  const media = {
    matches: false,
    addEventListener(_event: string, callback: () => void) {
      notify = callback;
    },
    removeEventListener() {},
  };
  vi.stubGlobal("matchMedia", () => media);
  const { result } = renderHook(useDesktopScrollTrigger);
  act(() => {
    media.matches = true;
    notify();
  });
  await waitFor(() => expect(result.current).toBe(mocks.plugin));
  expect(mocks.register).toHaveBeenCalledWith(mocks.plugin);
});
