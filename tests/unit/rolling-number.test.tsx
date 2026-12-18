import "../helpers/match-media";
import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import RollingNumber from "@/components/homepage/RollingNumber";

afterEach(cleanup);

it("server-renders the complete value without shipping twenty hidden spans per digit", () => {
  const html = renderToStaticMarkup(<RollingNumber value="$12,345.67" />);
  expect(html).toContain("$12,345.67");
  expect(html).not.toContain("data-roll-track");
  expect(html.length).toBeLessThan(250);
});

it("keeps mobile and reduced-motion values readable when amounts change", () => {
  const view = render(<RollingNumber value="$49" />);
  expect(screen.getByText("$49")).toBeVisible();
  view.rerender(<RollingNumber value="$39" />);
  expect(screen.getByText("$39")).toBeVisible();
  expect(view.container.querySelector("[data-roll-track]")).toBeNull();
});
