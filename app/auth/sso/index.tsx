"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ArrowRight, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ControlledInput } from "@/components/form";
import AuthSplitLayout from "@/components/layout/auth/AuthSplitLayout";
import AuthNotice from "@/components/auth/AuthNotice";
import { authRoutes } from "@/core/auth";

const ERROR_MESSAGES: Record<string, string> = {
  ip_not_allowed:
    "Sign-in is not allowed from this IP address. Contact your workspace administrator.",
  unsupported_protocol:
    "This workspace is configured with an unsupported SSO protocol. Ask your administrator to configure OpenID Connect (OIDC). SAML is not supported.",
  mfa_sign_in_required:
    "This account requires two-factor authentication. Sign in with your password and complete the two-factor challenge.",
  identity_not_linked:
    "Sign in with your existing ClientFlow account first, then open SSO enrollment to link your identity. An email match alone cannot link accounts.",
  invalid_identity:
    "Your provider must return a signed identity token with a verified email address.",
  identity_provider_changed: "Your provider configuration changed. Please start again.",
  link_session_expired:
    "Your original sign-in session is no longer active. Sign in again before linking SSO.",
  recent_sign_in_required:
    "Open SSO enrollment, sign out and sign in again, then link your SSO identity within five minutes.",
  organization_required:
    "Enter your workspace slug to select its identity provider. Ask your administrator if you do not know it.",
  sso_not_configured:
    "This workspace is unavailable or has no usable SSO configuration. Check the slug or contact your administrator.",
  sso_discovery_failed: "Could not reach the identity provider. Try again or contact your admin.",
  state_mismatch: "SSO session expired. Please try again.",
  idp_error: "The identity provider returned an error. Contact your administrator.",
  callback_failed: "Sign-in failed during the callback. Please try again.",
  no_email: "The identity provider did not return an email address.",
  missing_params: "Invalid SSO response. Please try again.",
  not_a_member:
    "This account isn't a member of the organization you're signing in to. Ask an admin to invite you first.",
  email_not_verified:
    "Your identity provider hasn't verified this email address, so we can't create an account. Contact your administrator.",
};

const REASON_MESSAGES: Record<string, string> = {
  sso_required: "Your organization requires SSO. Please sign in through your identity provider.",
};

const ssoSchema = z.object({
  organizationSlug: z.string().trim().min(1, "Enter your workspace slug.").max(128),
  email: z.union([
    z.literal(""),
    z.string().trim().email({ message: "Enter a valid email address." }),
  ]),
});

type SsoFormValues = z.infer<typeof ssoSchema>;

const SsoPage = () => {
  const searchParams = useSearchParams();
  const errorKey = searchParams.get("error");
  const reasonKey = searchParams.get("reason");
  const prefillEmail = searchParams.get("email") ?? "";
  const organizationSlug = searchParams.get("org");
  const [loading, setLoading] = useState(false);

  const {
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<SsoFormValues>({
    resolver: zodResolver(ssoSchema),
    defaultValues: { organizationSlug: organizationSlug ?? "", email: prefillEmail },
  });

  const onSubmit = (values: SsoFormValues) => {
    setLoading(true);
    const params = new URLSearchParams({ org: values.organizationSlug });
    if (values.email) params.set("email", values.email);
    // Redirect to the initiate endpoint - the browser follows the redirect chain
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- HTTP endpoint starts an external IdP redirect; this must be a document navigation.
    window.location.assign(`/api/auth/sso/initiate?${params.toString()}`);
  };

  return (
    <AuthSplitLayout
      title="Sign in with SSO"
      description="Enter your workspace slug to continue via its identity provider. You can get the slug from your administrator."
      panelTitle="Single Sign-On"
      panelDescription="Access your ClientFlow workspace securely through your organization's identity provider."
    >
      <p className="text-muted-foreground mt-4 text-sm">
        Need to link or verify your existing account?{" "}
        <Link href="/auth/sso/enroll" className="text-primary underline">
          Open SSO enrollment
        </Link>
        .
      </p>
      <form className="mt-6 space-y-4" onSubmit={handleSubmit(onSubmit)}>
        {reasonKey && REASON_MESSAGES[reasonKey] && (
          <AuthNotice tone="info" message={REASON_MESSAGES[reasonKey]} />
        )}
        {errorKey && (
          <AuthNotice
            tone="error"
            message={ERROR_MESSAGES[errorKey] ?? "An unexpected error occurred. Please try again."}
          />
        )}

        <ControlledInput
          name="organizationSlug"
          label="Workspace slug"
          control={control}
          error={errors.organizationSlug}
          placeholder="my-workspace"
          autoComplete="off"
        />
        <ControlledInput
          name="email"
          label="Email (optional)"
          type="email"
          control={control}
          error={errors.email}
          placeholder="you@company.com"
          autoComplete="email"
        />

        <Button type="submit" className="w-full cursor-pointer" disabled={loading}>
          {loading ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Redirecting…
            </>
          ) : (
            <>
              Continue with SSO
              <ArrowRight className="ml-2 h-4 w-4" />
            </>
          )}
        </Button>
      </form>

      <p className="text-muted-foreground mt-4 text-center text-sm">
        Not using SSO?{" "}
        <Link href={authRoutes.signIn} className="text-primary font-medium hover:underline">
          Sign in with password
        </Link>
      </p>
    </AuthSplitLayout>
  );
};

export default SsoPage;
