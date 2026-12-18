"use client";

import { useCallback, useRef, useSyncExternalStore, type KeyboardEvent } from "react";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { Check, CheckCheck, ClipboardList, FolderKanban, Receipt, Users } from "lucide-react";
import styles from "./Landing.module.css";
import RollingNumber from "./RollingNumber";

gsap.registerPlugin(useGSAP);

const steps = [
  {
    title: "Client relationships",
    short: "Clients",
    icon: Users,
    description:
      "Bring client details, notes, and files together. Start every conversation with the context you need.",
  },
  {
    title: "Project delivery",
    short: "Projects",
    icon: FolderKanban,
    description:
      "Plan the project, give each task an owner, and make progress visible to your team and your client.",
  },
  {
    title: "Invoicing & payments",
    short: "Invoices",
    icon: Receipt,
    description:
      "Invoice for the work you deliver, track payments, and keep a clear view of your business.",
  },
];

export default function WorkflowSection() {
  const storyRef = useRef<HTMLDivElement>(null);
  const subscribe = useCallback((onChange: () => void) => {
    const story = storyRef.current;
    if (!story) return () => {};
    story.addEventListener("clientflow:workflow-step", onChange);
    return () => story.removeEventListener("clientflow:workflow-step", onChange);
  }, []);
  const activeStep = useSyncExternalStore(
    subscribe,
    () => Number(storyRef.current?.dataset.activeStep ?? 0),
    () => 0,
  );
  const previousStep = useRef(activeStep);
  useGSAP(
    () => {
      if (previousStep.current === activeStep) return;
      previousStep.current = activeStep;
      const media = gsap.matchMedia();
      media.add(
        {
          compact: "(max-width: 999px), (max-height: 719px)",
          reduce: "(prefers-reduced-motion: reduce)",
        },
        (context) => {
          if (!context.conditions?.compact || context.conditions?.reduce) return;
          const panel = storyRef.current?.querySelector(`[data-story-panel][data-selected="true"]`);
          if (panel)
            gsap.from(panel, {
              autoAlpha: 0,
              y: 16,
              duration: 0.42,
              ease: "power3.out",
              clearProps: "opacity,visibility,transform",
            });
        },
      );
      return () => media.revert();
    },
    { scope: storyRef, dependencies: [activeStep], revertOnUpdate: true },
  );

  function chooseStep(index: number) {
    const story = storyRef.current;
    if (!story) return;
    story.dataset.activeStep = String(index);
    story.dispatchEvent(new CustomEvent("clientflow:workflow-step", { detail: index }));
    story.dispatchEvent(new CustomEvent("clientflow:workflow-select", { detail: index }));
  }
  function onStepKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const direction = ["ArrowRight", "ArrowDown"].includes(event.key)
      ? 1
      : ["ArrowLeft", "ArrowUp"].includes(event.key)
        ? -1
        : 0;
    if (!direction && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? steps.length - 1
          : (index + direction + steps.length) % steps.length;
    chooseStep(next);
    document.getElementById("workflow-tab-" + next)?.focus();
  }
  return (
    <section
      id="workflow"
      className={[styles.section, styles.workflowSection].join(" ")}
      aria-labelledby="workflow-heading"
    >
      <div className={styles.container}>
        <div className={styles.sectionHeading} data-reveal>
          <div>
            <span className={styles.eyebrow}>THE WHOLE PICTURE</span>
            <h2 id="workflow-heading">
              One workflow.
              <br />
              <em>Zero loose ends.</em>
            </h2>
          </div>
          <p>
            From the first conversation to the final invoice, every part of the client journey stays
            connected.
          </p>
        </div>
        <div ref={storyRef} className={styles.story} data-story-pin data-active-step={activeStep}>
          <div className={styles.storyCopy}>
            <div
              className={styles.storySteps}
              role="tablist"
              aria-label="Explore the client workflow"
            >
              {steps.map(({ title, short, icon: Icon, description }, index) => (
                <button
                  type="button"
                  className={styles.storyStep}
                  data-story-step
                  key={title}
                  id={"workflow-tab-" + index}
                  role="tab"
                  aria-selected={activeStep === index}
                  aria-label={title}
                  aria-controls="workflow-panel"
                  tabIndex={activeStep === index ? 0 : -1}
                  onClick={() => chooseStep(index)}
                  onKeyDown={(event) => onStepKey(event, index)}
                >
                  <span className={styles.storyStepIcon} data-story-marker>
                    <Icon size={19} />
                  </span>
                  <span className={styles.storyStepContent}>
                    <span className={styles.storyStepTitle}>
                      <span className={styles.storyLongLabel}>{title}</span>
                      <span className={styles.storyShortLabel}>{short}</span>
                    </span>
                    <span className={styles.storyStepDescription}>{description}</span>
                  </span>
                </button>
              ))}
            </div>
            <p className={styles.storyMobileDescription} id="workflow-description">
              {steps[activeStep].description}
            </p>
            <div className={styles.storyProgress} aria-hidden="true">
              <span data-story-progress />
            </div>
            <p className={styles.storyHint}>Choose a stage, or scroll through the journey.</p>
          </div>
          <div
            className={styles.storyPanels}
            role="tabpanel"
            id="workflow-panel"
            aria-labelledby={"workflow-tab-" + activeStep}
            tabIndex={0}
          >
            <div
              className={[styles.storyPanel, styles.storyClient].join(" ")}
              data-story-panel
              data-selected={activeStep === 0}
              aria-hidden={activeStep !== 0}
            >
              <span className={styles.storyPanelEyebrow}>YOUR NEXT GREAT CLIENT</span>
              <div className={styles.storyProfile}>
                <span>N</span>
                <div>
                  <h3>Northstar Studio</h3>
                  <p>Brand strategy & digital design</p>
                </div>
              </div>
              <div className={styles.storyDetails}>
                <div>
                  <small>CONTACT</small>
                  <strong>Alex Morgan</strong>
                </div>
                <div>
                  <small>RELATIONSHIP</small>
                  <strong>Active client</strong>
                </div>
              </div>
              <div className={styles.storyNote}>
                <ClipboardList size={18} />
                <div>
                  <strong>Every great project starts here.</strong>
                  <p>Project brief, shared files, and the whole conversation. All in context.</p>
                </div>
              </div>
              <span className={styles.storySample}>Example client workspace</span>
            </div>
            <div
              className={[styles.storyPanel, styles.storyProject].join(" ")}
              data-story-panel
              data-selected={activeStep === 1}
              aria-hidden={activeStep !== 1}
            >
              <span className={styles.storyPanelEyebrow}>MAKE THE WORK HAPPEN</span>
              <h3>Website relaunch</h3>
              <p>A shared plan. A clear next step.</p>
              <div className={styles.storyTasks}>
                {[
                  "Align on the project brief",
                  "Explore the visual direction",
                  "Build the digital experience",
                  "Share for client review",
                ].map((task, index) => (
                  <div key={task}>
                    <span>
                      {index < 2 ? <Check size={16} /> : <span className={styles.taskCircle} />}
                    </span>
                    <strong>{task}</strong>
                    <span className={styles.avatar}>{["AM", "JD", "SK", "JL"][index]}</span>
                  </div>
                ))}
              </div>
              <div className={styles.storyProjectStatus}>
                <CheckCheck size={18} />
                <span>From “what’s next?” to “we’ve got this.”</span>
              </div>
              <span className={styles.storySample}>Illustrative project</span>
            </div>
            <div
              className={[styles.storyPanel, styles.storyInvoice].join(" ")}
              data-story-panel
              data-selected={activeStep === 2}
              aria-hidden={activeStep !== 2}
            >
              <span className={styles.storyPanelEyebrow}>GREAT WORK, ACCOUNTED FOR</span>
              <div className={styles.storyInvoiceTop}>
                <Receipt size={28} />
                <span className={styles.tableBadge}>Paid</span>
              </div>
              <h3>Invoice CF-1024</h3>
              <p>Website relaunch · Northstar Studio</p>
              <strong className={styles.storyInvoiceAmount}>
                <RollingNumber
                  value="$4,800.00"
                  active={activeStep === 2}
                  fractionClassName={styles.storyInvoiceFraction}
                />
              </strong>
              <div className={styles.storyReceiptLine} />
              <div className={styles.storyInvoiceFoot}>
                <Check size={17} />
                <span>Everything adds up.</span>
              </div>
              <span className={styles.storySample}>Example invoice · Not a real transaction</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
