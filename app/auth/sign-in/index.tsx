"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { TurnstileWidget } from "@/components/security/TurnstileWidget";
import AuthNotice from "@/components/auth/AuthNotice";
import AuthSplitLayout from "@/components/layout/auth/AuthSplitLayout";
import { ControlledInput } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authRoutes, getAuthErrorMessage, useGoogleSignIn, useSignIn } from "@/core/auth";
import { useMutation } from "@tanstack/react-query";
import { verifyTwoFactorCode } from "@/core/auth/repository";
import GooogleIcon from "@/components/ui/google-icon";
import { safeInternalRedirect } from "@/lib/safe-redirect";

const signInSchema = z.object({
  email: z.string().email({ message: "Enter a valid email address." }),
  password: z.string().min(1, { message: "Password is required." }),
});

type SignInFormValues = z.infer<typeof signInSchema>;

const SignIn = () => {
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirectTo = safeInternalRedirect(searchParams.get("redirectTo"), authRoutes.dashboard);

  const reason = searchParams.get("reason");
  const oauthError = searchParams.get("error");

  const signIn = useSignIn();
  const googleSignIn = useGoogleSignIn();
  const [challengeEmail, setChallengeEmail] = useState<string | null>(null);
  const [captchaToken, setCaptchaToken] = useState("");
  const [challengeVersion, setChallengeVersion] = useState(0);
  const [apiError, setApiError] = useState<string | null>(null);
  const [twoFactorRequired, setTwoFactorRequired] = useState(false);
  const [totpCode, setTotpCode] = useState("");
  const [backupCodeMode, setBackupCodeMode] = useState(false);
  const [desktopHandoff, setDesktopHandoff] = useState(false);
  const [openingWorkspace, setOpeningWorkspace] = useState(false);

  function openWorkspace() {
    setOpeningWorkspace(true);
    router.replace(redirectTo);
  }

  const verifyTotp = useMutation({
    mutationFn: () => verifyTwoFactorCode(totpCode, backupCodeMode),
    onSuccess: () => {
      openWorkspace();
    },
    onError: (err) => {
      setApiError(getAuthErrorMessage(err, "Invalid verification code."));
    },
  });

  const {
    control,
    handleSubmit,
    formState: { errors, isSubmitting, isReady },
  } = useForm<SignInFormValues>({
    resolver: zodResolver(signInSchema),
    defaultValues: { email: "", password: "" },
  });
  const watchedEmail = useWatch({ control, name: "email" });
  const challengeRequired = challengeEmail === watchedEmail.trim().toLowerCase();
  const busy =
    !isReady || signIn.isPending || googleSignIn.isPending || isSubmitting || openingWorkspace;

  const onSubmit = async (values: SignInFormValues) => {
    if (!isReady || openingWorkspace || signIn.isPending) return;
    setApiError(null);
    try {
      // Authenticate the account (including MFA) before workspace-specific SSO enforcement.
      // This also lets members enroll a provider identity without an SSO redirect loop.
      const result = await signIn.mutateAsync({
        email: values.email,
        password: values.password,
        callbackURL: redirectTo,
        ...(captchaToken ? { cfTurnstileResponse: captchaToken } : {}),
      });

      setChallengeEmail(null);
      if (result && "twoFactorRequired" in result && result.twoFactorRequired) {
        setTwoFactorRequired(true);
        return;
      }
      openWorkspace();
    } catch (err) {
      if ((err as { code?: string })?.code === "SIGN_IN_CHALLENGE_REQUIRED")
        setChallengeEmail(values.email.trim().toLowerCase());
      setApiError(getAuthErrorMessage(err, "Unable to sign in."));
    } finally {
      setCaptchaToken("");
      setChallengeVersion((value) => value + 1);
    }
  };

  async function handleGoogleSignIn() {
    if (busy) return;
    setApiError(null);

    // Inside the Electron shell, Google blocks OAuth in embedded user agents.
    // Hand off to the system browser via the preload bridge - the desktop
    // app receives the completed session through a clientflow:// deep link.
    if (typeof window !== "undefined" && window.electronAPI?.startDesktopLogin) {
      setDesktopHandoff(false);
      try {
        const opened = await window.electronAPI.startDesktopLogin();
        if (!opened) return;
        setDesktopHandoff(true);
      } catch (err) {
        setApiError(getAuthErrorMessage(err, "Unable to open your browser for sign-in."));
      }
      return;
    }

    try {
      await googleSignIn.mutateAsync(redirectTo);
    } catch (err) {
      setApiError(getAuthErrorMessage(err, "Unable to continue with Google."));
    }
  }

  if (twoFactorRequired) {
    return (
      <AuthSplitLayout
        title="Two-factor authentication"
        description={
          backupCodeMode
            ? "Enter one of your saved one-time backup codes."
            : "Enter the 6-digit code from your authenticator app."
        }
        panelTitle="Welcome back"
        panelDescription="Sign in to manage clients, projects, billing, and your internal operations from one place."
      >
        <div className="mt-6 space-y-4">
          {openingWorkspace && <p role="status">Opening your workspace...</p>}
          {apiError && <AuthNotice tone="error" message={apiError} />}
          <div className="space-y-1.5">
            <label className="text-foreground text-sm font-medium" htmlFor="totp-code">
              {backupCodeMode ? "Backup code" : "Verification code"}
            </label>
            <Input
              id="totp-code"
              value={totpCode}
              disabled={verifyTotp.isPending || openingWorkspace}
              onChange={(e) =>
                setTotpCode(
                  backupCodeMode
                    ? e.target.value.slice(0, 100)
                    : e.target.value.replace(/\D/g, "").slice(0, 6),
                )
              }
              onKeyDown={(e) =>
                e.key === "Enter" &&
                (backupCodeMode ? totpCode.trim().length > 0 : totpCode.length === 6) &&
                !verifyTotp.isPending &&
                !openingWorkspace &&
                verifyTotp.mutate()
              }
              placeholder={backupCodeMode ? "Backup code" : "000000"}
              maxLength={backupCodeMode ? 100 : 6}
              className="text-center font-mono text-lg tracking-widest"
              autoFocus
            />
          </div>
          <Button
            className="w-full cursor-pointer"
            onClick={() => verifyTotp.mutate()}
            disabled={
              (backupCodeMode ? !totpCode.trim() : totpCode.length < 6) ||
              verifyTotp.isPending ||
              openingWorkspace
            }
          >
            {openingWorkspace
              ? "Opening your workspace..."
              : verifyTotp.isPending
                ? "Verifying..."
                : "Verify"}
          </Button>
          <Button
            variant="outline"
            disabled={verifyTotp.isPending || openingWorkspace}
            onClick={() => {
              setBackupCodeMode(!backupCodeMode);
              setTotpCode("");
              setApiError(null);
            }}
          >
            {backupCodeMode ? "Use authenticator" : "Use a backup code"}
          </Button>
          <div className="text-center">
            <button
              type="button"
              disabled={verifyTotp.isPending || openingWorkspace}
              className="text-muted-foreground hover:text-foreground text-xs transition-colors"
              onClick={() => {
                setTwoFactorRequired(false);
                setTotpCode("");
                setApiError(null);
              }}
            >
              Back to sign in
            </button>
          </div>
        </div>
      </AuthSplitLayout>
    );
  }

  return (
    <AuthSplitLayout
      title="Sign in"
      description="Enter your credentials to access your account."
      panelTitle="Welcome back"
      panelDescription="Sign in to manage clients, projects, billing, and your internal operations from one place."
    >
      <form
        method="post"
        action="/auth/sign-in/fallback"
        className="mt-6 space-y-4"
        onSubmit={handleSubmit(onSubmit)}
        aria-busy={busy}
      >
        {reason === "javascript_required" && (
          <AuthNotice
            tone="info"
            message="Sign-in could not start. Enable JavaScript or reload the page, then try again."
          />
        )}
        {oauthError && (
          <AuthNotice
            tone="error"
            message={
              oauthError === "IP_NOT_ALLOWED"
                ? "Sign-in is not allowed from this IP address. Contact your workspace administrator."
                : "Unable to complete Google sign-in. Please try again."
            }
          />
        )}
        {openingWorkspace && <p role="status">Opening your workspace...</p>}
        {reason === "session_expired" && (
          <AuthNotice tone="info" message="Your session has expired. Please sign in again." />
        )}
        {reason === "desktop_handoff_expired" && (
          <AuthNotice
            tone="info"
            message="Your previous desktop sign-in expired. Please try again."
          />
        )}
        {desktopHandoff && (
          <AuthNotice
            tone="info"
            message="We've opened your browser to finish signing in with Google. Return here once it's done - the desktop app will sign you in automatically."
          />
        )}
        {apiError && <AuthNotice tone="error" message={apiError} />}

        <Button
          type="button"
          variant="outline"
          className="w-full cursor-pointer"
          onClick={handleGoogleSignIn}
          disabled={busy}
        >
          <GooogleIcon className="mr-2 h-4 w-4" />
          {googleSignIn.isPending ? "Redirecting..." : "Continue with Google"}
        </Button>

        <div className="relative flex items-center gap-3">
          <div className="bg-border h-px flex-1" />
          <span className="text-muted-foreground text-xs">OR</span>
          <div className="bg-border h-px flex-1" />
        </div>

        <ControlledInput
          name="email"
          disabled={busy}
          label="Email"
          type="email"
          control={control}
          error={errors.email}
          placeholder="you@company.com"
          autoComplete="email"
        />

        <ControlledInput
          name="password"
          disabled={busy}
          label="Password"
          type="password"
          control={control}
          error={errors.password}
          placeholder="Enter your password"
          autoComplete="current-password"
          showPasswordToggle
          labelAddon={
            <Link href={authRoutes.forgotPassword} className="text-primary text-xs hover:underline">
              Forgot password?
            </Link>
          }
        />

        {challengeRequired && <TurnstileWidget key={challengeVersion} onToken={setCaptchaToken} />}
        <Button
          type="submit"
          className="w-full cursor-pointer"
          disabled={busy || (challengeRequired && !captchaToken)}
        >
          {!isReady
            ? "Preparing sign-in..."
            : openingWorkspace
              ? "Opening your workspace..."
              : busy
                ? "Signing in..."
                : "Sign In"}
        </Button>
      </form>

      <div className="text-muted-foreground mt-4 text-center text-sm">
        Don&apos;t have an account?{" "}
        <Link
          href={
            redirectTo && redirectTo !== authRoutes.dashboard
              ? `${authRoutes.signUp}?redirectTo=${encodeURIComponent(redirectTo)}`
              : authRoutes.signUp
          }
          className="text-primary font-medium hover:underline"
        >
          Sign up
        </Link>
      </div>

      <div className="text-muted-foreground mt-3 flex items-center justify-center gap-3 text-xs">
        <Link href="/auth/sso" className="hover:text-foreground transition-colors">
          Sign in with SSO →
        </Link>
        <span className="text-border">·</span>
        <Link href={authRoutes.signInOtp} className="hover:text-foreground transition-colors">
          Email me a sign-in code
        </Link>
      </div>
    </AuthSplitLayout>
  );
};

export default SignIn;
