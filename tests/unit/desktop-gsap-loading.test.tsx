import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { useDesktopGsap } from "@/hooks/use-desktop-gsap";

const mocks = vi.hoisted(() => ({ loads: 0, revert: vi.fn() }));
vi.mock("gsap", () => {
  mocks.loads++;
  return {
    default: {
      context: (setup: (context: unknown) => unknown) => {
        setup({ add: (_name: string, callback: unknown) => callback });
        return { revert: mocks.revert };
      },
    },
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("keeps GSAP unloaded on mobile and reverts desktop enhancements when eligibility changes", async () => {
  let change = () => {};
  const media = {
    matches: false,
    addEventListener: (_name: string, callback: () => void) => {
      change = callback;
    },
    removeEventListener: vi.fn(),
  };
  vi.stubGlobal("matchMedia", () => media);
  const setup = vi.fn();
  const hook = renderHook(() => {
    const scope = useRef<HTMLDivElement>(null);
    useDesktopGsap(setup, { scope });
  });
  await act(async () => {
    await Promise.resolve();
  });
  expect(mocks.loads).toBe(0);
  expect(setup).not.toHaveBeenCalled();
  act(() => {
    media.matches = true;
    change();
  });
  await waitFor(() => expect(setup).toHaveBeenCalledOnce());
  expect(mocks.loads).toBe(1);
  act(() => {
    media.matches = false;
    change();
  });
  expect(mocks.revert).toHaveBeenCalledOnce();
  hook.unmount();
  expect(media.removeEventListener).toHaveBeenCalled();
});
