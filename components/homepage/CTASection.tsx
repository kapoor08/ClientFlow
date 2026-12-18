import Link from "next/link";
import { Layers3 } from "lucide-react";
import styles from "./Landing.module.css";

export default function CTASection() {
  return (
    <section className={styles.ctaSection} aria-labelledby="cta-heading">
      <div className={styles.container}>
        <div className={styles.ctaPanel}>
          <span className={styles.ctaMark}>
            <Layers3 size={30} />
          </span>
          <span className={styles.eyebrow}>MAKE ROOM FOR YOUR BEST WORK</span>
          <h2 id="cta-heading">
            Less managing.
            <br />
            <span>More making it happen.</span>
          </h2>
          <p>
            Your clients, your team, your next big project.
            <br />
            Bring it all into flow.
          </p>
          <div className={styles.actions}>
            <Link prefetch={false} href="/auth/sign-up" className={styles.primaryButton}>
              Find your flow
            </Link>
            <Link prefetch={false} href="/contact" className={styles.secondaryButton}>
              Talk to our team
            </Link>
          </div>
          <span className={styles.ctaFootnote}>One workspace. A whole lot of possibility.</span>
        </div>
      </div>
    </section>
  );
}
