import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import SsoSettings from "@/app/(protected)/settings/sso/page";

const mocks = vi.hoisted(() => ({ query: vi.fn(), mutate: vi.fn() }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: mocks.query,
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useMutation: () => ({ mutate: mocks.mutate, isPending: false }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const callbackUrl = "https://configured-app.example/api/auth/sso/callback";
describe("CF-008: SSO settings protocol presentation", () => {
  beforeEach(() => {
    cleanup();
    mocks.query.mockReturnValue({
      data: { ssoConfig: null, callbackUrl },
      isPending: false,
      isError: false,
    });
  });
  it("shows only OIDC fields and the server-configured callback URI", () => {
    render(<SsoSettings />);
    expect(screen.getByText("OpenID Connect (OIDC)")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("SP Entity ID")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Identity Provider SSO URL")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Client ID")).toBeInTheDocument();
    expect(screen.getByText(callbackUrl)).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: "Require SSO for this workspace" }),
    ).not.toBeChecked();
  });
  it("warns about a saved SAML configuration instead of silently displaying it as active OIDC", () => {
    mocks.query.mockReturnValue({
      data: { ssoConfig: { enabled: true, providerType: "saml" }, callbackUrl },
    });
    render(<SsoSettings />);
    expect(screen.getByRole("alert")).toHaveTextContent("SAML is not supported");
    expect(screen.getByRole("switch")).not.toBeChecked();
  });
  it("retains a working legacy OIDC vendor configuration", () => {
    mocks.query.mockReturnValue({
      data: {
        ssoConfig: {
          enabled: true,
          providerType: "okta",
          clientId: "old-client",
          clientSecret: "secret",
          discoveryUrl: "https://idp.example/discovery",
        },
        callbackUrl,
      },
    });
    render(<SsoSettings />);
    expect(screen.getByLabelText("Client ID")).toHaveValue("old-client");
    expect(screen.getByRole("switch")).toBeChecked();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
  it("prevents replacing settings after a load failure", () => {
    mocks.query.mockReturnValue({ isError: true, isPending: false });
    render(<SsoSettings />);
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load SSO settings");
    expect(screen.getByRole("button", { name: "Save Configuration" })).toBeDisabled();
  });
});
