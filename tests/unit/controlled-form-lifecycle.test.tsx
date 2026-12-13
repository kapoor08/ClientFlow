import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useForm, useWatch } from "react-hook-form";
import {
  ControlledFileUpload,
  type FileItem,
} from "@/components/form/controlled/media/ControlledFileUpload";
import { ControlledPhoneInput } from "@/components/form/controlled/input/ControlledPhoneInput";
import { SubscriptionCard } from "@/components/billing/SubscriptionCard";

afterEach(cleanup);
function UploadForm() {
  const form = useForm<{ attachments: FileItem[] }>({ defaultValues: { attachments: [] } });
  const files = useWatch({ control: form.control, name: "attachments" });
  return (
    <>
      <ControlledFileUpload name="attachments" control={form.control} />
      <output aria-label="file count">{files.length}</output>
      <button onClick={() => form.reset({ attachments: [] })}>Reset attachments</button>
    </>
  );
}
function PhoneForm({ label }: { label: string }) {
  const form = useForm<{ phone: string }>({ defaultValues: { phone: "" } });
  return (
    <ControlledPhoneInput name="phone" control={form.control} defaultCountry="US" label={label} />
  );
}

describe("CF-091 stable controlled-form hook lifecycles", () => {
  it("updates real RHF state and clears the upload preview on an external reset", async () => {
    const { container } = render(<UploadForm />);
    const input = container.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).not.toBeNull();
    fireEvent.change(input!, {
      target: { files: [new File(["pdf"], "fixture.pdf", { type: "application/pdf" })] },
    });
    await waitFor(() => expect(screen.getByLabelText("file count")).toHaveTextContent("1"));
    expect(screen.getByText("fixture.pdf")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Reset attachments" }));
    await waitFor(() => expect(screen.queryByText("fixture.pdf")).toBeNull());
    expect(screen.getByLabelText("file count")).toHaveTextContent("0");
  });
  it("preserves the phone input DOM node and focus across form and parent renders", () => {
    const { rerender } = render(<PhoneForm label="Phone" />);
    const input = screen.getByPlaceholderText("Phone number");
    input.focus();
    fireEvent.change(input, { target: { value: "2025550123" } });
    expect(screen.getByPlaceholderText("Phone number")).toBe(input);
    rerender(<PhoneForm label="Contact phone" />);
    expect(screen.getByPlaceholderText("Phone number")).toBe(input);
    expect(input).toHaveFocus();
    expect(input).toHaveAttribute("maxlength");
  });
  it("updates the renewal countdown from an external clock and cleans up its timer", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T12:00:00Z"));
    try {
      const { unmount, rerender } = render(
        <SubscriptionCard subscription={null} onViewPlans={() => {}} />,
      );
      rerender(
        <SubscriptionCard
          subscription={{
            planName: "Team",
            planCode: "team",
            status: "active",
            billingCycle: "monthly",
            currentPeriodEnd: "2026-12-09T12:00:01Z",
            monthlyPriceCents: 1000,
            yearlyPriceCents: null,
            cancelAtPeriodEnd: false,
          }}
          onViewPlans={() => {}}
        />,
      );
      expect(screen.getByText("Renews in 2 days")).toBeVisible();
      act(() => vi.advanceTimersByTime(60_000));
      expect(screen.getByText("Renews tomorrow")).toBeVisible();
      unmount();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
