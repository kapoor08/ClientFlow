import Link from "next/link";
import { Check, CheckCheck, Layers3, Receipt } from "lucide-react";
import WorkspacePreview from "./WorkspacePreview";
import styles from "./Landing.module.css";

export default function HeroSection() {
  return (
    <section className={styles.hero} aria-labelledby="hero-heading">
      <div className={styles.heroGridLines} aria-hidden="true" />
      <div className={styles.container}>
        <div className={styles.heroCopy}>
          <span className={styles.eyebrow} data-hero-lead>
            <Layers3 size={15} /> THE WORKSPACE FOR CLIENT WORK
          </span>
          <h1 id="hero-heading">
            <span className={styles.headlineMask}>
              <span data-hero-line>Great client work.</span>
            </span>
            <span className={styles.headlineMask}>
              <span data-hero-line>
                Without the{" "}
                <em className={styles.typedWord} data-typed-word>
                  <span className="sr-only">busywork.</span>
                  <span className={styles.typedVisual} aria-hidden="true">
                    {Array.from("busywork.").map((letter, index) => (
                      <span key={index} className={styles.typedChar} data-typed-char>
                        {letter}
                      </span>
                    ))}
                    <span className={styles.typingCaret} data-typing-caret />
                  </span>
                  <span className={styles.typedUnderline} data-typed-underline aria-hidden="true" />
                </em>
              </span>
            </span>
          </h1>
          <p data-hero-lead>
            Clients, projects, and billing. Finally on the same page.
            <br className={styles.desktopBreak} /> Give your team the clarity to do what they do
            best.
          </p>
          <div className={styles.actions} data-hero-actions>
            <Link prefetch={false} href="/auth/sign-up" className={styles.primaryButton}>
              Start free trial
            </Link>
            <Link prefetch={false} href="#workspace-preview" className={styles.secondaryButton}>
              Explore workspace
            </Link>
          </div>
          <div className={styles.heroNotes} data-hero-actions>
            <span>
              <Check size={14} /> No credit card required
            </span>
            <span>
              <Check size={14} /> Your workspace, your way
            </span>
          </div>
        </div>
        <div className={styles.productStage} data-product-stage>
          <div className={styles.productBackdrop} aria-hidden="true">
            <div className={styles.productOrbit} data-hero-orbit />
            <div className={styles.productOrbitInner} />
            <span className={styles.backdropWord}>in flow.</span>
          </div>
          <div className={styles.floatingReview} data-float-card>
            <span>
              <CheckCheck size={18} />
            </span>
            <div>
              <strong>A little less chasing.</strong>
              <small>Website relaunch · Ready for review</small>
            </div>
          </div>
          <div className={styles.floatingInvoice} data-float-card>
            <span>
              <Receipt size={18} />
            </span>
            <div>
              <strong>One more thing, taken care of.</strong>
              <small>Invoice CF-1024 · Paid</small>
            </div>
          </div>
          <div className={styles.previewDepth} data-preview-depth>
            <WorkspacePreview />
          </div>
        </div>
        <div className={styles.capabilityStrip} data-reveal>
          <span>BUILT AROUND THE WAY YOU WORK</span>
          <div>
            <span>Creative studios</span>
            <span>Digital agencies</span>
            <span>Consultants</span>
            <span>Service teams</span>
          </div>
        </div>
      </div>
    </section>
  );
}
