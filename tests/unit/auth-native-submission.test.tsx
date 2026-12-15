import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Controller, type Control, type FieldValues } from "react-hook-form";
import type { ReactNode } from "react";

const mutations = vi.hoisted(() => ({ signup: vi.fn(), reset: vi.fn() }));
beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams("token=synthetic-reset-token"),
}));
vi.mock("@/core/auth", () => ({
  authRoutes: {
    dashboard: "/dashboard",
    signIn: "/auth/sign-in",
    signUp: "/auth/sign-up",
    forgotPassword: "/auth/forgot-password",
    signInOtp: "/auth/sign-in-otp",
    verifyEmail: "/auth/verify-email",
  },
  useSignIn: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSignUp: () => ({ mutateAsync: mutations.signup, isPending: false }),
  useResetPassword: () => ({ mutateAsync: mutations.reset, isPending: false }),
  useGoogleSignIn: () => ({ mutateAsync: vi.fn(), isPending: false }),
  getAuthErrorMessage: () => "Unable to authenticate.",
}));
vi.mock("@/core/auth/repository", () => ({ verifyTwoFactorCode: vi.fn() }));
vi.mock("@/components/security/TurnstileWidget", () => ({ TurnstileWidget: () => null }));
vi.mock("@/components/layout/auth/AuthSplitLayout", () => ({
  default: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock("@/components/form", () => ({
  ControlledInput: ({
    name,
    control,
    disabled,
    type = "text",
  }: {
    name: string;
    control: Control<FieldValues>;
    disabled?: boolean;
    type?: string;
  }) => (
    <Controller
      name={name}
      control={control}
      render={({ field }) => <input {...field} disabled={disabled} type={type} />}
    />
  ),
}));
import SignIn from "@/app/auth/sign-in";
import SignUp from "@/app/auth/sign-up";
import ResetPassword from "@/app/auth/reset-password";

describe("password forms before client handlers attach", () => {
  it.each([SignIn, SignUp, ResetPassword])(
    "keeps %s credentials out of native GET requests",
    (Component) => {
      const html = renderToString(
        <QueryClientProvider client={new QueryClient()}>
          <Component />
        </QueryClientProvider>,
      );
      const root = document.createElement("div");
      root.innerHTML = html;
      const form = root.querySelector("form")!;
      expect(form.method).toBe("post");
      expect(form.getAttribute("action")).toBe("/auth/sign-in/fallback");
      for (const control of form.querySelectorAll("input,button[type=submit]"))
        expect(control).toBeDisabled();
      // Disabled successful controls are omitted even if a native submission is forced.
      expect([...new FormData(form).keys()]).toEqual([]);
    },
  );

  it.each([
    {
      Component: SignUp,
      mutation: mutations.signup,
      values: {
        firstName: "Fixture",
        lastName: "Owner",
        email: "signup@example.invalid",
        password: "Strong-Test1!",
        confirmPassword: "Strong-Test1!",
      },
      expected: { email: "signup@example.invalid", password: "Strong-Test1!" },
    },
    {
      Component: ResetPassword,
      mutation: mutations.reset,
      values: { password: "Strong-Test1!", confirmPassword: "Strong-Test1!" },
      expected: { token: "synthetic-reset-token", password: "Strong-Test1!" },
    },
  ])(
    "submits $Component through its existing client mutation after hydration",
    async ({ Component, mutation, values, expected }) => {
      mutation.mockResolvedValue({});
      const user = userEvent.setup();
      const { container } = render(
        <QueryClientProvider client={new QueryClient()}>
          <Component />
        </QueryClientProvider>,
      );
      for (const [name, value] of Object.entries(values)) {
        const input = container.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
        expect(input).toBeEnabled();
        await user.type(input, value);
      }
      await user.click(container.querySelector<HTMLButtonElement>('button[type="submit"]')!);
      await waitFor(() => expect(mutation).toHaveBeenCalledWith(expect.objectContaining(expected)));
    },
  );
});
