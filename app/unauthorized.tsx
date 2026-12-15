import { getServerSession } from "@/server/auth/session";
import { AccountAccessControls } from "@/components/auth/AccountAccessControls";
import Link from "next/link";
import { ShieldAlert, ArrowLeft, LogIn } from "lucide-react";
import { Button } from "@/components/ui/button";

const Unauthorized = async () => {
  const session = await getServerSession({ action: "authentication" });
  return (
    <div className="bg-background flex min-h-screen items-center justify-center px-6">
      <div className="mx-auto max-w-lg text-center">
        <div className="relative mx-auto mb-8 flex h-32 w-32 items-center justify-center">
          <div className="bg-destructive/5 absolute inset-0 rounded-full" />
          <div className="bg-destructive/10 absolute inset-3 rounded-full" />
          <ShieldAlert size={48} className="text-destructive relative" />
        </div>
        <h1 className="font-display text-foreground text-3xl font-bold sm:text-4xl">
          Access denied
        </h1>
        <p className="text-muted-foreground mt-3 text-lg">
          You don&apos;t have permission to view this page. Please sign in with an authorized
          account or contact your administrator.
        </p>
        <div className="mt-8 flex flex-col items-center gap-3 sm:flex-row sm:justify-center">
          {session?.user ? (
            <AccountAccessControls email={session.user.email} />
          ) : (
            <Button asChild size="lg">
              <Link href="/auth/sign-in">
                <LogIn size={16} className="mr-2" />
                Sign In
              </Link>
            </Button>
          )}
          <Button asChild variant="outline" size="lg">
            <Link href="/">
              <ArrowLeft size={16} className="mr-2" />
              Back to Home
            </Link>
          </Button>
        </div>
        <p className="text-muted-foreground mt-10 text-sm">
          Think this is a mistake?{" "}
          <Link
            href="/contact"
            className="text-primary font-medium underline-offset-4 hover:underline"
          >
            Contact support
          </Link>
        </p>
      </div>
    </div>
  );
};
export default Unauthorized;
