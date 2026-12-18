import {
  HeroSection,
  FeaturesSection,
  PricingSection,
  CTASection,
  WorkflowSection,
  FAQSection,
} from "@/components/homepage";
import { getPublicPlans } from "@/server/public/plans";
import LandingMotion from "@/components/homepage/LandingMotion";
import { Suspense } from "react";

async function PublicPricing() {
  const plans = await getPublicPlans();
  return <PricingSection plans={plans} />;
}

const Landing = () => {
  return (
    <LandingMotion>
      <HeroSection />
      <WorkflowSection />
      <FeaturesSection />
      <Suspense
        fallback={
          <section
            id="pricing"
            aria-label="Loading plans"
            aria-busy="true"
            className="min-h-[700px]"
          />
        }
      >
        <PublicPricing />
      </Suspense>
      <FAQSection />
      <CTASection />
    </LandingMotion>
  );
};
export default Landing;
