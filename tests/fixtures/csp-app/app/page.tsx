import { Suspense } from "react";
import { Features } from "./features";
import { headers } from "next/headers";
import Link from "next/link";
async function StreamedContent() {
  await new Promise((resolve) => setTimeout(resolve, 100));
  return <p>Streamed content ready</p>;
}
export default async function Page() {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <Suspense>
      <Link href="/details">Fixture details</Link>
      <Suspense fallback={<p>Streaming fixture...</p>}>
        <StreamedContent />
      </Suspense>
      <Features nonce={nonce} />
    </Suspense>
  );
}
