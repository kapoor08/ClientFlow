"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, ChevronDown } from "lucide-react";
import { refreshDesktopScrollTrigger } from "@/hooks/use-desktop-scroll-trigger";
import type { PublicPlan } from "@/server/public/plans";
import styles from "./Landing.module.css";
import pricing from "./Pricing.module.css";
import RollingNumber, { RollingText } from "./RollingNumber";

function money(cents: number, currency: string) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    maximumFractionDigits: cents % 100 ? 2 : 0,
  }).format(cents / 100);
}

function isTrial(plan: PublicPlan) {
  return plan.monthlyPriceCents === 0 && /trial/i.test(plan.name);
}

function PlanAmount({ plan, yearly }: { plan: PublicPlan; yearly: boolean }) {
  const annual = yearly && plan.yearlyPriceCents != null;
  const cents = annual ? plan.yearlyPriceCents : plan.monthlyPriceCents;
  const custom = cents == null || plan.code === "enterprise";
  const currency = plan.currencyCode || "USD";
  return (
    <>
      <div className={[pricing.amount, custom ? pricing.customAmount : ""].join(" ")}>
        <strong>
          {custom ? (
            "Let’s talk"
          ) : (
            <RollingNumber value={money(annual ? Math.round(cents! / 12) : cents!, currency)} />
          )}
        </strong>
        {!custom && <span>{isTrial(plan) ? "to get started" : "/ month"}</span>}
      </div>
      <p className={pricing.billing}>
        {custom ? (
          "A plan built around your organization."
        ) : isTrial(plan) ? (
          "Explore the workspace before choosing a paid plan."
        ) : annual ? (
          <>
            <RollingNumber value={money(cents!, currency)} /> billed yearly
          </>
        ) : yearly && !annual && cents !== 0 ? (
          "Billed monthly · yearly billing not available"
        ) : (
          "Billed monthly"
        )}
      </p>
    </>
  );
}

function FeatureList({ plan }: { plan: PublicPlan }) {
  return (
    <ul className={pricing.featureList}>
      {plan.features.map((feature) => (
        <li key={feature}>
          <Check size={16} aria-hidden="true" />
          <span>
            <RollingText value={feature} />
          </span>
        </li>
      ))}
    </ul>
  );
}

export default function PricingSection({ plans }: { plans: PublicPlan[] }) {
  const [yearly, setYearly] = useState(false);
  const supportsYearly = plans.some(
    (plan) => plan.yearlyPriceCents != null && plan.yearlyPriceCents > 0,
  );
  const savings = Math.max(
    0,
    ...plans.map((plan) =>
      plan.monthlyPriceCents && plan.yearlyPriceCents != null && plan.yearlyPriceCents > 0
        ? Math.floor((1 - plan.yearlyPriceCents / (plan.monthlyPriceCents * 12)) * 100)
        : 0,
    ),
  );
  const paidPlans = plans.filter((plan) => !isTrial(plan));
  const trialPlans = plans.filter(isTrial);
  return (
    <section
      id="pricing"
      className={[styles.section, pricing.section].join(" ")}
      aria-labelledby="pricing-heading"
    >
      <div className={styles.container}>
        <div className={pricing.intro}>
          <div>
            <span className={styles.eyebrow}>PLANS & PRICING</span>
            <h2 id="pricing-heading">
              A plan for
              <br />
              <em>what’s next.</em>
            </h2>
            <p>Start with a free trial. Find the right fit as your team grows.</p>
          </div>
          {supportsYearly && (
            <div className={pricing.billingControl}>
              <span>Choose your billing</span>
              <div
                className={pricing.toggle}
                role="group"
                aria-label="Billing period"
                data-yearly={yearly}
              >
                <button aria-pressed={!yearly} onClick={() => setYearly(false)}>
                  Monthly
                </button>
                <button aria-pressed={yearly} onClick={() => setYearly(true)}>
                  Yearly
                </button>
              </div>
              {savings > 0 && (
                <span className={pricing.savings}>
                  Save up to <RollingNumber value={savings + "%"} /> with yearly billing
                </span>
              )}
            </div>
          )}
        </div>

        {!!paidPlans.length && (
          <div className={pricing.grid}>
            {paidPlans.map((plan) => {
              const featured = plan.recommendedBadge === "popular";
              const custom = plan.monthlyPriceCents == null || plan.code === "enterprise";
              return (
                <article
                  key={plan.code}
                  data-price-card
                  data-paid-plan
                  aria-label={plan.name + " plan"}
                  className={[pricing.card, featured ? pricing.recommended : ""].join(" ")}
                >
                  <div className={pricing.title}>
                    <h3>{plan.name}</h3>
                    {featured && (
                      <span className={pricing.badge}>
                        <span aria-hidden="true" /> Recommended
                      </span>
                    )}
                  </div>
                  <p className={pricing.description}>{plan.description}</p>
                  <PlanAmount plan={plan} yearly={yearly} />
                  <Link
                    prefetch={false}
                    href={custom ? "/contact" : "/auth/sign-up"}
                    className={pricing.button}
                  >
                    {custom ? "Talk to our team" : "Start free trial"}
                  </Link>
                  <div className={pricing.features}>
                    <p>Included in {plan.name}</p>
                    <FeatureList plan={plan} />
                  </div>
                  {!!plan.trialDays && (
                    <span className={pricing.trial}>
                      <RollingNumber value={plan.trialDays} />
                      -day free trial
                    </span>
                  )}
                </article>
              );
            })}
          </div>
        )}

        {trialPlans.map((plan) => (
          <article
            key={plan.code}
            data-price-card
            data-trial-plan
            aria-label={plan.name + " plan"}
            className={pricing.trialCard}
          >
            <div className={pricing.trialRow}>
              <div className={pricing.trialIntro}>
                <span className={pricing.trialLabel}>START HERE</span>
                <h3>{plan.name}</h3>
                <p>{plan.description}</p>
              </div>
              <div className={pricing.trialPrice}>
                <PlanAmount plan={plan} yearly={false} />
              </div>
              <Link prefetch={false} href="/auth/sign-up" className={pricing.trialButton}>
                Explore ClientFlow
              </Link>
            </div>
            {!!plan.features.length && (
              <details className={pricing.trialDetails} onToggle={refreshDesktopScrollTrigger}>
                <summary>
                  See what’s included in your trial <ChevronDown size={16} aria-hidden="true" />
                </summary>
                <FeatureList plan={plan} />
              </details>
            )}
            {!!plan.trialDays && (
              <span className={pricing.trial}>
                <RollingNumber value={plan.trialDays} />
                -day free trial
              </span>
            )}
          </article>
        ))}
        {!plans.length && (
          <p className={styles.pricingEmpty}>
            We’re updating our plans.{" "}
            <Link prefetch={false} href="/contact">
              Contact us for pricing.
            </Link>
          </p>
        )}
        <p className={pricing.help}>
          Need a hand choosing?{" "}
          <Link prefetch={false} href="/contact">
            Talk to our team.
          </Link>
        </p>
      </div>
    </section>
  );
}
