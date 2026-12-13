import { buildMetadata } from "@/lib/seo";
import { softwareApplicationSchema } from "@/lib/jsonLd";
import { getPublicPlans } from "@/server/public/plans";
import PricingPage from ".";
import { headers } from "next/headers";

// Data refresh interval; the root nonce layout renders HTML per request.
export const revalidate = 86_400;

export const metadata = buildMetadata({
  title: "Pricing",
  description:
    "Simple, transparent pricing for teams of every size. Choose the ClientFlow plan that fits your agency and start managing clients, projects, and billing in one place.",
  path: "/pricing",
});

export default async function Page() {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const plans = await getPublicPlans();

  const pricedPlans = plans
    .map((p) => p.monthlyPriceCents)
    .filter((c): c is number => c !== null && c > 0);

  const lowPrice = pricedPlans.length ? Math.min(...pricedPlans) / 100 : 0;
  const highPrice = pricedPlans.length ? Math.max(...pricedPlans) / 100 : 0;

  return (
    <>
      <script
        nonce={nonce}
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: softwareApplicationSchema({ lowPriceUsd: lowPrice, highPriceUsd: highPrice }),
        }}
      />
      <PricingPage plans={plans} />
    </>
  );
}
