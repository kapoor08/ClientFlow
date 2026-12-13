"use client";

import { LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useSignOut } from "@/core/auth";
import { toast } from "sonner";

export default function SignOutButton() {
  const signOut = useSignOut();

  async function handleSignOut() {
    try {
      await signOut.mutateAsync();
    } catch {
      toast.error("Unable to sign out. Please try again.");
    }
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="cursor-pointer gap-2"
      onClick={handleSignOut}
      disabled={signOut.isPending}
    >
      <LogOut size={16} />
      {signOut.isPending ? "Signing out..." : "Sign out"}
    </Button>
  );
}
