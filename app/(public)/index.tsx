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

const Landing = async () => {
  const plans = await getPublicPlans();
  return (
    <LandingMotion>
      <HeroSection />
      <WorkflowSection />
      <FeaturesSection />
      <PricingSection plans={plans} />
      <FAQSection />
      <CTASection />
    </LandingMotion>
  );
};
export default Landing;
