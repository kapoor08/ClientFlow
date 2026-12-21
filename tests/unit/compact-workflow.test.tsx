import "../helpers/match-media";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import WorkflowSection from "@/components/homepage/WorkflowSection";

afterEach(cleanup);

it("keeps compact workflow selection and keyboard navigation usable without animations", () => {
  render(<WorkflowSection />);
  const projects = screen.getByRole("tab", { name: "Project delivery" });
  fireEvent.click(projects);
  expect(projects).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", projects.id);
  fireEvent.keyDown(projects, { key: "End" });
  const invoices = screen.getByRole("tab", { name: "Invoicing & payments" });
  expect(invoices).toHaveAttribute("aria-selected", "true");
  expect(invoices).toHaveFocus();
  fireEvent.keyDown(invoices, { key: "Home" });
  expect(screen.getByRole("tab", { name: "Client relationships" })).toHaveFocus();
});
