import { LoaderCircle } from "lucide-react";

export default function PageLoading() {
  return (
    <div
      role="status"
      className="text-muted-foreground flex min-h-screen items-center justify-center gap-3"
    >
      <LoaderCircle className="h-5 w-5 animate-spin" aria-hidden="true" />
      <span>Loading your page...</span>
    </div>
  );
}
