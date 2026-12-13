import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Controller, type Control } from "react-hook-form";
import type { ReactNode } from "react";

const mocks = vi.hoisted(() => ({
  signIn: vi.fn(),
  google: vi.fn(),
  verify: vi.fn(),
  replace: vi.fn(),
  success: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams("redirectTo=/projects"),
}));
vi.mock("@/core/auth", () => ({
  authRoutes: {
    dashboard: "/dashboard",
    forgotPassword: "/auth/forgot-password",
    signUp: "/auth/sign-up",
    signInOtp: "/auth/sign-in-otp",
  },
  useSignIn: () => ({ mutateAsync: mocks.signIn, isPending: false }),
  useGoogleSignIn: () => ({ mutateAsync: mocks.google, isPending: false }),
  getAuthErrorMessage: (error: Error) => error.message,
}));
vi.mock("@/core/auth/repository", () => ({ verifyTwoFactorCode: mocks.verify }));
vi.mock("@/components/security/TurnstileWidget", () => ({
  TurnstileWidget: ({ onToken }: { onToken: (token: string) => void }) => (
    <button type="button" onClick={() => onToken("challenge-token")}>
      Complete challenge
    </button>
  ),
}));
vi.mock("sonner", () => ({ toast: { success: mocks.success } }));
vi.mock("@/components/layout/auth/AuthSplitLayout", () => ({
  default: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock("@/components/form", () => ({
  ControlledInput: ({
    name,
    label,
    control,
    disabled,
    type,
  }: {
    name: "email" | "password";
    label: string;
    control: Control<{ email: string; password: string }>;
    disabled?: boolean;
    type: string;
  }) => (
    <Controller
      name={name}
      control={control}
      render={({ field }) => (
        <label>
          {label}
          <input {...field} type={type} disabled={disabled} />
        </label>
      )}
    />
  ),
}));

import SignIn from "@/app/auth/sign-in";

function showSignIn() {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}
    >
      <SignIn />
    </QueryClientProvider>,
  );
}
async function submit() {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Email"), "member@example.com");
  await user.type(screen.getByLabelText("Password"), "correct-password");
  await user.click(screen.getByRole("button", { name: "Sign In" }));
  return user;
}

describe("sign-in navigation feedback", () => {
  beforeEach(() => {
    cleanup();
    vi.resetAllMocks();
    delete window.electronAPI;
  });

  it.each([true, false])(
    "reports desktop browser handoff only when the confirmed native operation returns %s",
    async (opened) => {
      const startDesktopLogin = vi.fn().mockResolvedValue(opened);
      window.electronAPI = {
        platform: "win32",
        isDesktop: true,
        openExternal: vi.fn(),
        startDesktopLogin,
      };
      showSignIn();
      await userEvent.setup().click(screen.getByRole("button", { name: /Continue with Google/ }));
      await waitFor(() => expect(startDesktopLogin).toHaveBeenCalledOnce());
      if (opened) expect(screen.getByText(/We've opened your browser/)).toBeInTheDocument();
      else expect(screen.queryByText(/We've opened your browser/)).not.toBeInTheDocument();
      expect(mocks.google).not.toHaveBeenCalled();
      delete window.electronAPI;
    },
  );

  it("navigates directly without an IP fetch and stays disabled while the workspace opens", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    mocks.signIn.mockResolvedValue({ user: { id: "member" } });
    showSignIn();
    await submit();
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/projects"));
    expect(screen.getByRole("status")).toHaveTextContent("Opening your workspace");
    expect(screen.getByRole("button", { name: "Opening your workspace..." })).toBeDisabled();
    expect(screen.getByLabelText("Email")).toBeDisabled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(mocks.success).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("keeps the form busy for the entire authentication request", async () => {
    let resolve!: (value: unknown) => void;
    mocks.signIn.mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    showSignIn();
    await submit();
    expect(screen.getByRole("button", { name: "Signing in..." })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Continue with Google/ })).toBeDisabled();
    await act(async () => {
      resolve({ user: { id: "member" } });
    });
    expect(mocks.signIn).toHaveBeenCalledOnce();
  });

  it("shows server policy errors and allows retrying without navigation", async () => {
    mocks.signIn.mockRejectedValue(new Error("Sign-in is not allowed from this IP address."));
    showSignIn();
    await submit();
    expect(
      await screen.findByText("Sign-in is not allowed from this IP address."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign In" })).toBeEnabled();
    expect(mocks.replace).not.toHaveBeenCalled();
  });
  it("requires and refreshes a bot challenge while preserving entered credentials", async () => {
    mocks.signIn.mockRejectedValueOnce(
      Object.assign(new Error("Complete the bot challenge."), {
        code: "SIGN_IN_CHALLENGE_REQUIRED",
      }),
    );
    mocks.signIn.mockRejectedValueOnce(new Error("Invalid password."));
    showSignIn();
    const user = await submit();
    expect(await screen.findByRole("button", { name: "Complete challenge" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign In" })).toBeDisabled();
    expect(screen.getByLabelText("Email")).toHaveValue("member@example.com");
    expect(screen.getByLabelText("Password")).toHaveValue("correct-password");
    await user.click(screen.getByRole("button", { name: "Complete challenge" }));
    await user.click(screen.getByRole("button", { name: "Sign In" }));
    await waitFor(() => expect(mocks.signIn).toHaveBeenCalledTimes(2));
    expect(mocks.signIn.mock.calls[1][0]).toMatchObject({ cfTurnstileResponse: "challenge-token" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Sign In" })).toBeDisabled());
    expect(screen.getByRole("link", { name: "Email me a sign-in code" })).toHaveAttribute(
      "href",
      "/auth/sign-in-otp",
    );
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("waits for MFA completion and keeps verification disabled during navigation", async () => {
    mocks.signIn.mockResolvedValue({ twoFactorRequired: true });
    mocks.verify.mockResolvedValue({ user: { id: "member" } });
    showSignIn();
    const user = await submit();
    expect(mocks.replace).not.toHaveBeenCalled();
    await user.type(await screen.findByLabelText("Verification code"), "123456");
    await user.click(screen.getByRole("button", { name: "Verify" }));
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/projects"));
    expect(screen.getByRole("button", { name: "Opening your workspace..." })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Back to sign in" })).toBeDisabled();
  });
});
