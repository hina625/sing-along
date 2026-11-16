import { ReactNode } from "react";
import type { Metadata, Viewport } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import { Rubik } from "next/font/google";

import "./globals.css";
import { Toaster } from "@/components/ui/toaster";
import { ThemeProvider } from "@/providers/ThemeProvider";
import AiChatWidget from "@/components/AiChatWidget";

const rubik = Rubik({ subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Sing Along",
  description: "Video calling App",
  icons: {
    icon: "/icons/full-logo.png",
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
          <ClerkProvider>
            <Toaster />
            {children}
            <AiChatWidget />
          </ClerkProvider>
        </ThemeProvider>

        <script src="/js/jquery.min.js"></script>
        <script src="/js/bootstrap.bundle.min.js"></script>
        <script src="/js/svg-injector.min.js"></script>
        <script src="/js/feather.min.js"></script>
        <script src="/js/quick-website.js"></script>
      </body>
    </html>
  );
}
