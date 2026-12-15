import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
vi.mock("@/components/ui/popover", () => ({
  Popover: ({ children }: { children: ReactNode }) => <>{children}</>,
  PopoverTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  PopoverContent: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/ui/select", () => ({
  Select: ({
    children,
    value,
    onValueChange,
  }: {
    children: ReactNode;
    value: string;
    onValueChange: (value: string) => void;
  }) => (
    <select value={value} onChange={(event) => onValueChange(event.target.value)}>
      {children}
    </select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ children, value }: { children: ReactNode; value: string }) => (
    <option value={value}>{children}</option>
  ),
}));
import { FiltersPopover } from "@/components/data-table/FiltersPopover";
afterEach(cleanup);
describe("filter option values stay distinct from the internal All choice", () => {
  it.each(["agency_plus", "__all__", "option:__all__"])(
    "round trips %s without changing the external filter value",
    (value) => {
      const change = vi.fn();
      const view = render(
        <FiltersPopover
          filters={[
            {
              key: "plan",
              label: "Plan",
              options: [{ value, label: "Catalog plan" }],
              value: "",
              onChange: change,
            },
          ]}
        />,
      );
      const option = screen.getByRole("option", { name: "Catalog plan" }) as HTMLOptionElement;
      fireEvent.change(screen.getByRole("combobox"), { target: { value: option.value } });
      expect(change).toHaveBeenCalledExactlyOnceWith(value);
      view.rerender(
        <FiltersPopover
          filters={[
            {
              key: "plan",
              label: "Plan",
              options: [{ value, label: "Catalog plan" }],
              value,
              onChange: change,
            },
          ]}
        />,
      );
      expect(screen.getByRole("combobox")).toHaveValue(option.value);
      const all = screen.getByRole("option", { name: "All" }) as HTMLOptionElement;
      fireEvent.change(screen.getByRole("combobox"), { target: { value: all.value } });
      expect(change).toHaveBeenLastCalledWith("");
    },
  );
});
