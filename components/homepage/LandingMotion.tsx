"use client";

import { useRef, useState, type ReactNode } from "react";
import { useDesktopGsap } from "@/hooks/use-desktop-gsap";
import type gsap from "gsap";
import { useDesktopScrollTrigger } from "@/hooks/use-desktop-scroll-trigger";
import { Pause, Play } from "lucide-react";
import styles from "./Landing.module.css";

export default function LandingMotion({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const loops = useRef<gsap.core.Animation[]>([]);
  const pausedRef = useRef(false);
  const typingPlayed = useRef(false);
  const [paused, setPaused] = useState(false);
  const ScrollTrigger = useDesktopScrollTrigger();

  useDesktopGsap(
    (gsap) => {
      if (!ScrollTrigger) return;
      const media = gsap.matchMedia();
      const container = root.current;
      media.add(
        {
          all: "(min-width: 0px)",
          desktop: "(min-width: 1000px) and (min-height: 720px)",
          fine: "(hover: hover) and (pointer: fine)",
          reduce: "(prefers-reduced-motion: reduce)",
        },
        (context) => {
          // Preserve the server-painted mobile hero: hiding it at hydration
          // postpones LCP until JavaScript and the intro animation finish.
          if (context.conditions?.reduce || !context.conditions?.desktop) return;
          const select = gsap.utils.selector(root);
          const intro = gsap.timeline({ defaults: { ease: "power3.out" } });
          intro
            .from("[data-hero-line]", {
              yPercent: 112,
              rotate: 2,
              autoAlpha: 0,
              duration: 1.15,
              stagger: 0.13,
            })
            .from("[data-hero-lead]", { y: 18, autoAlpha: 0, duration: 0.85, stagger: 0.1 }, 0.25)
            .from("[data-hero-actions]", { y: 18, autoAlpha: 0, duration: 0.7, stagger: 0.08 }, 0.5)
            .from("[data-product-frame]", { y: 65, autoAlpha: 0, duration: 1.3 }, 0.65)
            .from(
              "[data-float-card]",
              { scale: 0.92, autoAlpha: 0, duration: 0.85, stagger: 0.15 },
              1.1,
            );

          const typedWord = select("[data-typed-word]")[0] as HTMLElement | undefined;
          if (typedWord && !typingPlayed.current) {
            const letters = Array.from(
              typedWord.querySelectorAll<HTMLElement>("[data-typed-char]"),
            );
            const caret = typedWord.querySelector<HTMLElement>("[data-typing-caret]");
            if (caret) {
              gsap.set(letters, { autoAlpha: 0 });
              intro
                .call(
                  () => {
                    typedWord.dataset.typing = "running";
                  },
                  [],
                  0.95,
                )
                .set(caret, { autoAlpha: 1, x: 0 }, 0.95)
                .to(letters, { autoAlpha: 1, duration: 0.01, stagger: 0.085, ease: "none" }, 0.95);
              letters.forEach((letter, index) => {
                intro.set(
                  caret,
                  { x: () => letter.offsetLeft + letter.offsetWidth },
                  0.95 + index * 0.085,
                );
              });
              intro
                .call(
                  () => {
                    typingPlayed.current = true;
                    typedWord.dataset.typing = "complete";
                  },
                  [],
                  1.7,
                )
                .to(
                  caret,
                  { autoAlpha: 0, duration: 0.28, repeat: 2, yoyo: true, ease: "steps(1)" },
                  1.85,
                );
            }
          } else if (typedWord) {
            typedWord.dataset.typing = "complete";
          }
          const hero = select("section")[0] as HTMLElement;
          gsap.fromTo(
            "[data-typed-underline]",
            { scaleX: 0 },
            {
              scaleX: 1,
              ease: "none",
              scrollTrigger: {
                trigger: hero,
                start: () => Math.max(0, hero.getBoundingClientRect().top + window.scrollY - 80),
                end: context.conditions?.desktop ? "+=250" : "+=120",
                scrub: 0.45,
              },
            },
          );

          const ambient = gsap.timeline({ repeat: -1, yoyo: true, paused: pausedRef.current });
          ambient
            .to("[data-float-card]", { y: -10, duration: 3.5, stagger: 0.6, ease: "sine.inOut" }, 0)
            .to(
              "[data-hero-orbit]",
              { rotation: 9, scale: 1.05, duration: 6, ease: "sine.inOut" },
              0,
            );
          loops.current = [ambient];
          let removeStoryControls = () => {};
          let removePointerMotion = () => {};
          ScrollTrigger.create({
            trigger: select("[data-product-stage]")[0],
            start: "top bottom",
            end: "bottom top",
            onToggle: (self) => ambient.paused(!self.isActive || pausedRef.current),
          });

          if (context.conditions?.desktop && context.conditions?.fine) {
            const stage = select("[data-product-stage]")[0] as HTMLElement;
            const depth = select("[data-preview-depth]")[0];
            const orbit = select("[data-hero-orbit]")[0];
            const rotateX = gsap.quickTo(depth, "rotationX", { duration: 0.6, ease: "power3.out" });
            const rotateY = gsap.quickTo(depth, "rotationY", { duration: 0.6, ease: "power3.out" });
            const moveX = gsap.quickTo(orbit, "x", { duration: 0.8, ease: "power3.out" });
            const moveY = gsap.quickTo(orbit, "y", { duration: 0.8, ease: "power3.out" });
            // Initialize quickTo targets so resuming an idle tween preserves the resting pose.
            [rotateX, rotateY, moveX, moveY].forEach((move) => {
              move(0);
              move.tween.paused(pausedRef.current);
            });
            loops.current.push(rotateX.tween, rotateY.tween, moveX.tween, moveY.tween);
            const reset = () => {
              if (pausedRef.current) return;
              rotateX(0);
              rotateY(0);
              moveX(0);
              moveY(0);
            };
            const follow = (event: PointerEvent) => {
              if (event.pointerType !== "mouse" || pausedRef.current) return;
              const bounds = stage.getBoundingClientRect();
              const x = gsap.utils.clamp(
                -0.5,
                0.5,
                (event.clientX - bounds.left) / bounds.width - 0.5,
              );
              const y = gsap.utils.clamp(
                -0.5,
                0.5,
                (event.clientY - bounds.top) / bounds.height - 0.5,
              );
              rotateX(-y * 1.2);
              rotateY(x * 2);
              moveX(x * 18);
              moveY(y * 12);
            };
            stage.addEventListener("pointermove", follow, { passive: true });
            stage.addEventListener("pointerleave", reset);
            window.addEventListener("blur", reset);
            removePointerMotion = () => {
              stage.removeEventListener("pointermove", follow);
              stage.removeEventListener("pointerleave", reset);
              window.removeEventListener("blur", reset);
            };
          }

          if (context.conditions?.desktop) {
            gsap.fromTo(
              "[data-product-frame]",
              { rotateX: 7, transformPerspective: 1600, transformOrigin: "center top" },
              {
                rotateX: 0,
                ease: "none",
                scrollTrigger: {
                  trigger: select("[data-product-stage]")[0],
                  start: "top 90%",
                  end: "top 20%",
                  scrub: 1,
                },
              },
            );
            const panels = select("[data-story-panel]");
            const markers = select("[data-story-marker]");
            const storyElement = select("[data-story-pin]")[0] as HTMLElement;
            gsap.set(panels, { display: "block", position: "absolute" });
            gsap.set(panels.slice(1), { display: "block", autoAlpha: 0, y: 45, rotate: 3 });
            const activeMarker = {
              backgroundColor: "#1959dc",
              borderColor: "#1959dc",
              color: "#ffffff",
              duration: 0.3,
            };
            const inactiveMarker = {
              backgroundColor: "#ffffff",
              borderColor: "#cfdde8",
              color: "#326b9b",
              duration: 0.3,
            };
            gsap.set(markers[0], activeMarker);
            const story = gsap.timeline({
              scrollTrigger: {
                trigger: select("[data-story-pin]")[0],
                start: "top 110px",
                end: "+=1100",
                pin: true,
                scrub: 0.8,
                invalidateOnRefresh: true,
                onUpdate: (self) => {
                  const step = self.progress < 0.36 ? 0 : self.progress < 0.74 ? 1 : 2;
                  if (storyElement.dataset.activeStep !== String(step)) {
                    storyElement.dataset.activeStep = String(step);
                    storyElement.dispatchEvent(
                      new CustomEvent("clientflow:workflow-step", { detail: step }),
                    );
                  }
                },
              },
            });
            story
              .to({}, { duration: 0.35 })
              .to(panels[0], { autoAlpha: 0, y: -35, rotate: -3, duration: 0.45 }, 0.35)
              .to(panels[1], { autoAlpha: 1, y: 0, rotate: 0, duration: 0.6 }, 0.45)
              .to(markers[0], inactiveMarker, 0.45)
              .to(markers[1], activeMarker, 0.45)
              .to({}, { duration: 0.35 })
              .to(panels[1], { autoAlpha: 0, y: -35, rotate: -3, duration: 0.45 }, 1.4)
              .to(panels[2], { autoAlpha: 1, y: 0, rotate: 0, duration: 0.6 }, 1.5)
              .to(markers[1], inactiveMarker, 1.5)
              .to(markers[2], activeMarker, 1.5)
              .to({}, { duration: 0.3 });
            story.fromTo(
              "[data-story-progress]",
              { scaleX: 0 },
              { scaleX: 1, ease: "none", duration: story.duration() },
              0,
            );
            const selectStory = (event: Event) => {
              const step = (event as CustomEvent<number>).detail;
              const trigger = story.scrollTrigger;
              if (trigger)
                window.scrollTo({
                  top: trigger.start + (trigger.end - trigger.start) * [0.04, 0.5, 0.98][step],
                  behavior: "instant",
                });
            };
            storyElement.addEventListener("clientflow:workflow-select", selectStory);
            removeStoryControls = () =>
              storyElement.removeEventListener("clientflow:workflow-select", selectStory);
          }

          const revealTargets = select(
            `[data-reveal], .${styles.featureCard}, [data-price-card], .${styles.faqLayout} > div:first-child, .${styles.ctaPanel}`,
          );
          revealTargets.forEach((element: Element) =>
            gsap.from(element, {
              y: 38,
              autoAlpha: 0,
              duration: 0.95,
              ease: "power3.out",
              scrollTrigger: {
                trigger: element,
                start: "top 93%",
                toggleActions: "play none none none",
              },
            }),
          );
          select("[data-feature-visual]").forEach((element: Element) => {
            gsap.from(element, {
              y: 18,
              scale: 0.97,
              autoAlpha: 0,
              duration: 0.75,
              ease: "power3.out",
              clearProps: "transform,opacity,visibility",
              scrollTrigger: { trigger: element, start: "top 90%", once: true },
            });
          });
          const resize = () => ScrollTrigger.refresh();
          document.fonts.ready.then(() => {
            if (root.current) resize();
          });
          return () => {
            removeStoryControls();
            removePointerMotion();
            typedWord?.removeAttribute("data-typing");
            loops.current = [];
          };
        },
      );
      container?.setAttribute("data-motion-ready", "true");
      return () => {
        media.revert();
        container?.removeAttribute("data-motion-ready");
      };
    },
    { scope: root, dependencies: [ScrollTrigger] },
  );

  function toggleAmbient() {
    const next = !pausedRef.current;
    pausedRef.current = next;
    loops.current.forEach((animation) => animation.paused(next));
    setPaused(next);
  }

  return (
    <div ref={root} className={styles.landing} data-landing-motion>
      {children}
      <button
        type="button"
        className={styles.motionToggle}
        onClick={toggleAmbient}
        aria-pressed={paused}
        aria-label={paused ? "Resume ambient animation" : "Pause ambient animation"}
      >
        {paused ? <Play size={13} /> : <Pause size={13} />}
        <span>{paused ? "Motion paused" : "Pause motion"}</span>
      </button>
    </div>
  );
}
