"use client";

import { useRef } from "react";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { refreshDesktopScrollTrigger } from "@/hooks/use-desktop-scroll-trigger";
import Link from "next/link";
import { Plus } from "lucide-react";
import styles from "./Landing.module.css";

const questions = [
  {
    question: "Who is ClientFlow built for?",
    answer:
      "ClientFlow is built for agencies, freelancers, and service teams that manage client relationships, deliver projects, and handle invoicing. It brings the operational side of your work into one workspace.",
  },
  {
    question: "Can my clients access their projects?",
    answer:
      "Yes. Dedicated client portals let you share project updates, files, and invoices. You control what is visible to each client.",
  },
  {
    question: "Can I manage more than one workspace?",
    answer:
      "Yes. ClientFlow supports separate organizations with their own members, projects, clients, and settings. Workspace data is kept separate, and access is based on membership and permissions.",
  },
  {
    question: "How does invoicing work?",
    answer:
      "You can create and manage invoices, track their status, and view payment activity. ClientFlow also supports Stripe-powered billing and India GST tax breakdowns.",
  },
  {
    question: "How is access to my workspace protected?",
    answer:
      "ClientFlow includes role-based permissions, two-factor authentication, IP allowlisting, and audit logs. Workspace administrators manage access and security settings.",
  },
  {
    question: "Can I try it before choosing a plan?",
    answer:
      "Yes. Start with a free trial to explore the workspace. The available plans and their trial periods are listed in the pricing section above.",
  },
];

gsap.registerPlugin(useGSAP);

export default function FAQSection() {
  const root = useRef<HTMLElement>(null);
  useGSAP(
    (_, contextSafe) => {
      const media = gsap.matchMedia();
      media.add("(prefers-reduced-motion: no-preference)", () => {
        const cleanups = Array.from(root.current?.querySelectorAll("details") ?? [], (details) => {
          const summary = details.querySelector("summary")!;
          const answer = details.querySelector<HTMLElement>("[data-faq-answer]")!;
          const toggle = contextSafe!((event: Event) => {
            event.preventDefault();
            const wasOpen = details.open;
            const opening = (details.dataset.expanded ?? String(wasOpen)) !== "true";
            details.dataset.expanded = String(opening);
            const height = wasOpen ? answer.getBoundingClientRect().height : 0;
            const opacity = wasOpen ? Number(getComputedStyle(answer).opacity) : 0;
            gsap.killTweensOf(answer);
            if (opening) details.open = true;
            gsap.fromTo(
              answer,
              { height, opacity },
              {
                height: opening ? answer.scrollHeight : 0,
                opacity: opening ? 1 : 0,
                duration: 0.36,
                ease: "power2.inOut",
                onComplete: () => {
                  details.open = opening;
                  delete details.dataset.expanded;
                  gsap.set(answer, { clearProps: "height,opacity" });
                  refreshDesktopScrollTrigger();
                },
              },
            );
          });
          summary.addEventListener("click", toggle);
          return () => {
            summary.removeEventListener("click", toggle);
            gsap.killTweensOf(answer);
            if (details.dataset.expanded) details.open = details.dataset.expanded === "true";
            delete details.dataset.expanded;
            gsap.set(answer, { clearProps: "height,opacity" });
          };
        });
        return () => cleanups.forEach((cleanup) => cleanup());
      });
      return () => media.revert();
    },
    { scope: root },
  );
  return (
    <section
      ref={root}
      id="faq"
      className={[styles.section, styles.faqSection].join(" ")}
      aria-labelledby="faq-heading"
    >
      <div className={[styles.container, styles.faqLayout].join(" ")}>
        <div>
          <span className={styles.eyebrow}>GOOD QUESTIONS</span>
          <h2 id="faq-heading">
            A little more
            <br />
            <span>clarity.</span>
          </h2>
          <p>
            Curious about something else?
            <br />
            <Link prefetch={false} href="/contact">
              We’re happy to help.
            </Link>
          </p>
        </div>
        <div className={styles.faqList}>
          {questions.map(({ question, answer }) => (
            <details key={question}>
              <summary>
                {question}
                <Plus size={19} />
              </summary>
              <div className={styles.faqAnswer} data-faq-answer>
                <p>{answer}</p>
              </div>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
