import { ReactNode } from "react";
import type { Metadata, Viewport } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import { Rubik } from "next/font/google";

import "./globals.css";
import { Toaster } from "@/components/ui/toaster";
import { ThemeProvider } from "@/providers/ThemeProvider";
import AiChatWidget from "@/components/AiChatWidget";

const rubik = Rubik({ subsets: ["latin"] });

const SITE_URL = process.env.NEXT_PUBLIC_BASE_URL || "https://hgsingalong.com";
const SITE_NAME = "SingAlong Connect";
const SITE_DESCRIPTION =
  "SingAlong Connect is a professional communication platform for meetings, collaboration, live streaming, and audio broadcasting — built for teams, organizations, creators, and communities.";

// Icons come from app/favicon.ico, app/icon.png and app/apple-icon.png (file
// conventions), so no `icons` entry here.
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: `${SITE_NAME} – Meet, Collaborate, Grow`,
    template: `%s | ${SITE_NAME}`,
  },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    title: SITE_NAME,
    description: SITE_DESCRIPTION,
    url: "/",
    images: [{ url: "/images/home/hero-laptop.webp", alt: SITE_NAME }],
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_NAME,
    description: SITE_DESCRIPTION,
    images: ["/images/home/hero-laptop.webp"],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en" className="light" suppressHydrationWarning>
      <head>
        <link rel="stylesheet" href="/css/all.min.css" />
        <link rel="stylesheet" href="/css/quick-website.css" id="stylesheet" />
        {/* Set theme class before first paint so users don't see a dark→light flash.
            suppressHydrationWarning above is required because this script may flip
            the `class` from "dark" to "light" before React hydrates. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem('singalong.theme');var c=document.documentElement.classList;var d=t==='dark'||/^\\/(meeting\\/|whiteboard-embed)/.test(location.pathname);if(d){c.remove('light');c.add('dark');}else{c.remove('dark');c.add('light');}}catch(e){}})();`,
          }}
        />
      </head>
      <body className={`${rubik.className} bg-bg-dark`}>
        <ThemeProvider>
          <ClerkProvider
            signInFallbackRedirectUrl="/dashboard"
            signUpFallbackRedirectUrl="/dashboard"
            afterSignOutUrl="/sign-in"
          >
            <Toaster />
            {children}
            <AiChatWidget />
          </ClerkProvider>
        </ThemeProvider>

        {/* The legacy theme scripts (jQuery, Bootstrap, svg-injector, feather,
            quick-website.js) were removed: nothing renders the data-toggle /
            data-feather / .navbar-sticky hooks they act on. The theme CSS above
            is still used for layout. */}
      </body>
    </html>
  );
}
