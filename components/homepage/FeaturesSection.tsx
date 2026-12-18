import Link from "next/link";
import {
  Bell,
  Check,
  CheckCheck,
  FileText,
  FolderKanban,
  Globe2,
  LockKeyhole,
  MessageSquare,
  Receipt,
  ShieldCheck,
  Users,
} from "lucide-react";
import styles from "./Landing.module.css";
import RollingNumber from "./RollingNumber";

export default function FeaturesSection() {
  return (
    <section id="platform" className={styles.section} aria-labelledby="platform-heading">
      <div className={styles.container}>
        <div className={styles.sectionHeading}>
          <div>
            <span className={styles.eyebrow}>A PLACE FOR EVERYTHING</span>
            <h2 id="platform-heading">
              Less scattered.
              <br />
              <span>More connected.</span>
            </h2>
          </div>
          <p>
            Your best work happens when the details are taken care of. Keep the whole client journey
            connected, without the constant context switching.
          </p>
        </div>
        <div className={styles.featureGrid}>
          <article className={[styles.featureCard, styles.featureWide].join(" ")}>
            <div className={styles.featureIcon}>
              <Users size={22} />
            </div>
            <h3>
              Know the client.
              <br />
              Keep the context.
            </h3>
            <p>
              Contacts, projects, notes, and files. Everything that makes a client relationship
              work, in one shared place.
            </p>
            <div className={styles.clientMini} data-feature-visual>
              <div className={styles.clientMiniProfile}>
                <span>NS</span>
                <div>
                  <strong>Northstar Studio</strong>
                  <small>Client workspace · Example</small>
                </div>
                <span className={styles.tableBadge}>Active</span>
              </div>
              <div className={styles.clientMiniStats}>
                <div>
                  <strong>
                    <RollingNumber value={3} />
                  </strong>
                  <span>Projects</span>
                </div>
                <div>
                  <strong>
                    <RollingNumber value={8} />
                  </strong>
                  <span>Shared files</span>
                </div>
                <div>
                  <strong>
                    <RollingNumber value={1} />
                  </strong>
                  <span>Client portal</span>
                </div>
              </div>
              <div className={styles.clientMiniNote}>
                <MessageSquare size={15} />
                <span>Every conversation has its context.</span>
              </div>
            </div>
          </article>
          <article className={styles.featureCard}>
            <div className={styles.featureIcon}>
              <FolderKanban size={22} />
            </div>
            <h3>
              Keep good work
              <br />
              moving forward.
            </h3>
            <p>Give every task an owner, every project a plan, and your team a clear next step.</p>
            <div className={styles.taskMini} data-feature-visual>
              <div>
                <CheckCheck size={16} />
                <span>Project brief approved</span>
                <span className={styles.taskDone}>Done</span>
              </div>
              <div>
                <span className={styles.taskCircle} />
                <span>Design the experience</span>
                <span className={styles.avatar}>AM</span>
              </div>
              <div>
                <span className={styles.taskCircle} />
                <span>Share with the client</span>
                <span className={styles.avatar}>JD</span>
              </div>
            </div>
          </article>
          <article className={styles.featureCard}>
            <div className={styles.featureIcon}>
              <Receipt size={22} />
            </div>
            <h3>
              From great work
              <br />
              to getting paid.
            </h3>
            <p>
              Create invoices, track payments, and see your revenue with billing powered by Stripe.
            </p>
            <div className={styles.invoiceMini} data-feature-visual>
              <div>
                <Receipt size={18} />
                <span>Invoice CF-1024</span>
                <span className={styles.tableBadge}>Paid</span>
              </div>
              <strong>
                <RollingNumber value="$2,400.00" fractionClassName={styles.invoiceFraction} />
              </strong>
              <span>Brand identity · Example invoice</span>
              <div className={styles.invoiceMiniLine} />
              <small>
                <Check size={14} /> One more thing, taken care of.
              </small>
            </div>
          </article>
          <article className={[styles.featureCard, styles.featurePortal].join(" ")}>
            <div>
              <div className={styles.featureIcon}>
                <Globe2 size={22} />
              </div>
              <h3>
                A shared space.
                <br />A better client experience.
              </h3>
              <p>
                Give clients a dedicated portal for project updates, shared files, and invoices.
                Keep everyone on the same page.
              </p>
              <Link prefetch={false} href="/features">
                Explore the platform
              </Link>
            </div>
            <div className={styles.portalMini} data-feature-visual>
              <div>
                <span className={styles.portalAvatar}>N</span>
                <div>
                  <strong>Welcome, Northstar.</strong>
                  <small>Your project, all in one place.</small>
                </div>
                <LockKeyhole size={16} />
              </div>
              <p>
                <FolderKanban size={16} />
                <span>Website relaunch</span>
                <span className={styles.tableBadge}>In review</span>
              </p>
              <p>
                <FileText size={16} />
                <span>Brand guidelines.pdf</span>
                <Check size={15} />
              </p>
              <p>
                <Receipt size={16} />
                <span>Project invoices</span>
                <span>
                  <RollingNumber value={2} /> paid
                </span>
              </p>
              <span className={styles.portalMiniFooter}>CLIENT PORTAL PREVIEW</span>
            </div>
          </article>
        </div>
        <div className={styles.securityStrip}>
          <span className={styles.securityStripIcon}>
            <ShieldCheck size={25} />
          </span>
          <div>
            <h3>Your workspace. Your boundaries.</h3>
            <p>
              Role-based permissions, two-factor authentication, IP allowlisting, and audit logs.
            </p>
          </div>
          <Link prefetch={false} href="/security">
            Explore security
          </Link>
        </div>
        <div className={styles.smallCapabilities}>
          <span>
            <Bell size={17} /> Notifications that keep you in the loop
          </span>
          <span>
            <FileText size={17} /> Files right where you need them
          </span>
          <span>
            <LockKeyhole size={17} /> Separate workspaces by design
          </span>
        </div>
      </div>
    </section>
  );
}
