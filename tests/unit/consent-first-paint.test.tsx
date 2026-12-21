import { expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CookieConsentBanner } from "@/components/consent/CookieConsentBanner";
import { parseConsentCookie, type ConsentChoice } from "@/lib/consent";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

it("includes the first-visit consent paragraph in the server HTML", () => {
  const html = renderToStaticMarkup(<CookieConsentBanner initialChoice={null} />);
  expect(html).toContain('id="cookie-consent-body"');
  expect(html).toContain("Essential cookies keep you signed in");
  expect(html).toContain("Reject non-essential");
});

it("does not show the banner again for an existing consent choice", () => {
  const choice: ConsentChoice = {
    v: 1,
    essential: true,
    analytics: false,
    marketing: false,
    ts: 123,
  };
  const cookie = `other=value;cf_consent=${encodeURIComponent(JSON.stringify(choice))}; other2=value`;
  expect(parseConsentCookie(cookie)).toEqual(choice);
  expect(
    renderToStaticMarkup(<CookieConsentBanner initialChoice={parseConsentCookie(cookie)} />),
  ).toBe("");
});

it.each(["", "cf_consent=invalid", "cf_consent=%ZZ", "cf_consent=%7B%22v%22%3A2%7D"])(
  "treats missing or invalid consent as a first visit (%s)",
  (cookie) => {
    expect(parseConsentCookie(cookie)).toBeNull();
  },
);
