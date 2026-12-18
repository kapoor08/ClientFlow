import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { OptionalAnalytics } from "@/components/analytics/OptionalAnalytics";
import { writeConsent } from "@/lib/consent";

vi.mock("next/dynamic", () => ({
  default: () => () => <span data-testid="analytics-sdk" />,
}));

afterEach(() => {
  cleanup();
  document.cookie = "cf_consent=; Max-Age=0; Path=/";
});

it("keeps the SDK unloaded until analytics consent, then retains its opt-out listener", () => {
  render(<OptionalAnalytics />);
  expect(screen.queryByTestId("analytics-sdk")).toBeNull();
  act(() => {
    writeConsent({ analytics: false, marketing: true });
  });
  expect(screen.queryByTestId("analytics-sdk")).toBeNull();
  act(() => {
    writeConsent({ analytics: true, marketing: false });
  });
  expect(screen.getByTestId("analytics-sdk")).toBeInTheDocument();
  act(() => {
    writeConsent({ analytics: false, marketing: false });
  });
  expect(screen.getByTestId("analytics-sdk")).toBeInTheDocument();
});

it("loads the analytics boundary for an existing opted-in visitor", () => {
  writeConsent({ analytics: true, marketing: false });
  render(<OptionalAnalytics />);
  expect(screen.getByTestId("analytics-sdk")).toBeInTheDocument();
});
