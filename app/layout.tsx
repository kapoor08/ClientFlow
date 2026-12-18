import type { Metadata, Viewport } from "next";
import { GeistMono } from "geist/font/mono";
import localFont from "next/font/local";
import ClientProviders from "@/providers/ClientProviders";
import NextTopLoader from "nextjs-toploader";
import { seoConfig } from "@/config/seo";
import { organizationSchema, webSiteSchema } from "@/lib/jsonLd";
import { CookieConsentBanner } from "@/components/consent/CookieConsentBanner";
import { OptionalAnalytics } from "@/components/analytics/OptionalAnalytics";
import { Suspense } from "react";
import { headers } from "next/headers";
import { parseConsentCookie } from "@/lib/consent";
import "./globals.css";

const sora = localFont({
  src: "./fonts/Sora-latin.woff2",
  weight: "400 800",
  variable: "--font-sora",
  display: "swap",
});
const sourceSans = localFont({
  src: "./fonts/SourceSans3-latin.woff2",
  weight: "400 700",
  variable: "--font-source-sans",
  display: "swap",
});
const jetbrainsMono = localFont({
  src: "./fonts/JetBrainsMono-latin.woff2",
  weight: "400 500",
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(seoConfig.siteUrl),
  title: {
    default: `${seoConfig.brand.name} - ${seoConfig.brand.tagline}`,
    template: `%s | ${seoConfig.brand.name}`,
  },
  description: seoConfig.brand.shortDescription,
  applicationName: seoConfig.brand.name,
  authors: [{ name: seoConfig.brand.legalName }],
  creator: seoConfig.brand.legalName,
  publisher: seoConfig.brand.legalName,
  formatDetection: { email: false, address: false, telephone: false },
  icons: {
    icon: "/favicon.ico",
    apple: "/logo-app.png",
  },
  openGraph: {
    siteName: seoConfig.brand.name,
    locale: seoConfig.locale,
    type: "website",
    images: [
      {
        url: seoConfig.ogImage.url,
        width: seoConfig.ogImage.width,
        height: seoConfig.ogImage.height,
        alt: seoConfig.ogImage.alt,
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    site: seoConfig.twitter.site,
    creator: seoConfig.twitter.creator,
    images: [seoConfig.ogImage.url],
  },
  manifest: "/manifest.webmanifest",
  keywords: [...seoConfig.keywords],
};

export const viewport: Viewport = {
  themeColor: seoConfig.themeColor,
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Reading request headers opts the HTML tree into request-time rendering.
  // A build-time/ISR shell cannot share the per-response CSP nonce.
  const requestHeaders = await headers();
  const nonce = requestHeaders.get("x-nonce") ?? undefined;
  const passwordForm = /^\/auth\/(?:sign-in|sign-up|reset-password)$/.test(
    requestHeaders.get("x-pathname") ?? "",
  );
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${sora.variable} ${sourceSans.variable} ${jetbrainsMono.variable}`}
    >
      <head>
        <link
          rel="preload"
          href="/fonts/GeistSans.woff2"
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />
        {/* Organization + WebSite JSON-LD - site-wide structured data */}
        <script
          nonce={nonce}
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: organizationSchema() }}
        />
        <script
          nonce={nonce}
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: webSiteSchema() }}
        />
      </head>
      <body className={`font-geist-sans ${GeistMono.variable} scrollbar-thin antialiased`}>
        {passwordForm && (
          <noscript>
            <p className="text-muted-foreground p-6 text-sm">
              JavaScript is required to use this account form. Enable it and reload this page.
            </p>
          </noscript>
        )}
        <NextTopLoader
          nonce={nonce}
          color="#ffffff33"
          initialPosition={0.08}
          crawlSpeed={200}
          height={4}
          crawl={true}
          showSpinner={false}
          easing="ease-in-out"
          speed={200}
        />
        <ClientProviders nonce={nonce}>{children}</ClientProviders>
        {/* Omit the analytics client and SDK entirely when it is not configured. */}
        {process.env.NEXT_PUBLIC_POSTHOG_KEY?.trim() && (
          <Suspense fallback={null}>
            <OptionalAnalytics />
          </Suspense>
        )}
        <CookieConsentBanner
          initialChoice={parseConsentCookie(requestHeaders.get("cookie") ?? "")}
        />
      </body>
    </html>
  );
}
