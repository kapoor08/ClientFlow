"use client";

import { useRef } from "react";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import styles from "./RollingNumber.module.css";

gsap.registerPlugin(useGSAP);

type Props = {
  value: string | number;
  active?: boolean;
  fractionClassName?: string;
};

/** Fixed-width digit reels; punctuation and the accessible value never spin. */
function Reels({ value, active = true, fractionClassName }: Props) {
  const root = useRef<HTMLSpanElement>(null);
  const formatted = String(value);
  useGSAP(
    (_, contextSafe) => {
      const element = root.current;
      if (!element || !active) return;
      const media = gsap.matchMedia();
      media.add("(prefers-reduced-motion: no-preference)", () => {
        let animation: gsap.core.Tween | undefined;
        const play = contextSafe!(() => {
          const tracks = element.querySelectorAll<HTMLElement>("[data-roll-track]");
          element.dataset.rolling = "true";
          animation = gsap.fromTo(
            tracks,
            { y: "0em" },
            {
              y: (_, track: HTMLElement) => `-${10 + Number(track.dataset.digit)}em`,
              duration: 1.25,
              stagger: { each: 0.055, from: "start" },
              ease: "power3.out",
              onComplete: () => {
                element.dataset.rolling = "false";
              },
            },
          );
        });
        const observer = new IntersectionObserver(
          (entries) => {
            if (entries.some((entry) => entry.isIntersecting)) {
              observer.disconnect();
              play();
            }
          },
          { threshold: 0.6 },
        );
        observer.observe(element);
        return () => {
          observer.disconnect();
          animation?.revert();
          element.removeAttribute("data-rolling");
        };
      });
      return () => media.revert();
    },
    { scope: root, dependencies: [active], revertOnUpdate: true },
  );

  function characters(text: string, offset = 0) {
    return Array.from(text, (character, index) =>
      /\d/.test(character) ? (
        <span className={styles.digit} key={offset + index}>
          <span
            className={styles.track}
            data-roll-track
            data-digit={character}
            style={{ transform: `translateY(-${character}em)` }}
          >
            {Array.from({ length: 20 }, (_, digit) => (
              <span key={digit}>{digit % 10}</span>
            ))}
          </span>
        </span>
      ) : (
        <span className={styles.punctuation} key={offset + index}>
          {character}
        </span>
      ),
    );
  }
  const decimal = fractionClassName ? formatted.lastIndexOf(".") : -1;
  return (
    <span ref={root} className={styles.number} data-roll-value={formatted}>
      <span className="sr-only">{formatted}</span>
      <span className={styles.visual} aria-hidden="true">
        {decimal < 0 ? (
          characters(formatted)
        ) : (
          <>
            {characters(formatted.slice(0, decimal))}
            <span className={fractionClassName}>
              {characters(formatted.slice(decimal), decimal)}
            </span>
          </>
        )}
      </span>
    </span>
  );
}

export default function RollingNumber(props: Props) {
  // Remount only the reels when a billing amount changes; old tweens clean up.
  return <Reels key={String(props.value)} {...props} />;
}

export function RollingText({ value }: { value: string }) {
  return value
    .split(/(\d[\d,]*(?:\.\d+)?\+?%?)/g)
    .map((part, index) => (/^\d/.test(part) ? <RollingNumber key={index} value={part} /> : part));
}
