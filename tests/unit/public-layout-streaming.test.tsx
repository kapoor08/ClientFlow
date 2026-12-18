// @vitest-environment node
import { PassThrough } from "node:stream";
import { renderToPipeableStream } from "react-dom/server";
import { expect, it, vi } from "vitest";
import PublicLayout from "@/components/layout/public/PublicLayout";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
const session = vi.hoisted(() => vi.fn(() => new Promise(() => {})));
vi.mock("@/server/auth/session", () => ({ getServerSession: session }));
vi.mock("@/server/organization-settings", () => ({
  getOrganizationRoleLabel: () => "Member",
  getOrganizationSettingsContextForUser: async () => null,
  getWorkspaceHomeHrefForRole: () => "/dashboard",
}));
vi.mock("@/components/layout/public/PublicHeader", () => ({
  default: () => <header>Public navigation</header>,
}));
vi.mock("@/components/layout/public/PublicFooter", () => ({
  default: () => <footer>Public footer</footer>,
}));

it("streams public content while the session lookup is still pending", async () => {
  const output = new PassThrough();
  let html = "";
  output.on("data", (chunk) => {
    html += chunk.toString();
  });
  const shell = new Promise<void>((resolve, reject) => {
    const stream = renderToPipeableStream(
      <PublicLayout>
        <h1>Visible public hero</h1>
      </PublicLayout>,
      {
        onShellReady() {
          stream.pipe(output);
          setImmediate(() => {
            stream.abort();
            resolve();
          });
        },
        onShellError: reject,
        onError() {},
      },
    );
  });
  await shell;
  expect(html).toContain("<main");
  expect(html).toContain("Visible public hero");
  expect(html).toContain("Public navigation");
  expect(session).toHaveBeenCalledWith({ action: "authentication" });
  expect(html).not.toContain('<div hidden id="S:');
});
