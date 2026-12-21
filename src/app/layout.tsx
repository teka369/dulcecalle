import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { AppShell } from "@/components/shell/AppShell";
import { PreviewHostBridge } from "@/components/shell/PreviewHostBridge";
import { SalesSyncBridge } from "@/components/shell/SalesSyncBridge";
import { PrepModal } from "@/components/shell/PrepModal";
import { StorageAutoPersist } from "@/components/shell/StorageAutoPersist";
import { PrepIndicator } from "@/components/shell/PrepIndicator";
import { SyncCenter } from "@/components/shell/SyncCenter";
import { SyncPill } from "@/components/shell/SyncPill";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { bootScriptSource } from "@/data/pwa/boot-restore";
import { bootEntityPatternSources } from "@/data/pwa/entity-href";
import { APP_TAGLINE, GENERIC_APP_DESCRIPTION, PLATFORM_NAME } from "@/domain/branding/branding";
import "./globals.css";

const BOOT_SCRIPT = bootScriptSource(bootEntityPatternSources());

// B1.1: self-hosted woff2 (latin subset, OFL). Inter variable for UI/amounts,
// Manrope 600 for the wordmark. No third-party font requests.
const inter = localFont({
  src: "./fonts/inter-latin-wght-normal.woff2",
  variable: "--font-inter",
  weight: "100 900",
  display: "swap",
  fallback: ["system-ui", "-apple-system", "Segoe UI", "Roboto", "Arial", "sans-serif"],
});

const manrope = localFont({
  src: "./fonts/manrope-latin-600-normal.woff2",
  variable: "--font-manrope",
  weight: "600",
  display: "swap",
  fallback: ["system-ui", "-apple-system", "Segoe UI", "Roboto", "Arial", "sans-serif"],
});

export const metadata: Metadata = {
  title: `${PLATFORM_NAME} · ${APP_TAGLINE}`,
  description: GENERIC_APP_DESCRIPTION,
  applicationName: PLATFORM_NAME,
  appleWebApp: {
    capable: true,
    title: PLATFORM_NAME,
    statusBarStyle: "default",
  },
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon.ico", sizes: "any" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  themeColor: "#F4F1EA",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="es"
      data-theme="neutral"
      data-mode="light"
      className={`${inter.variable} ${manrope.variable} h-full antialiased`}
      // The inline boot script may mark a cold offline ficha load before hydration.
      suppressHydrationWarning
    >
      <body className="min-h-full bg-bg font-sans text-ink">
        {/* Pre-hydration: remember the requested path (a cold offline ficha load is served its list document). */}
        <script dangerouslySetInnerHTML={{ __html: BOOT_SCRIPT }} />
        <PreviewHostBridge />
        <SalesSyncBridge />
        <PrepModal />
        <StorageAutoPersist />
        <PrepIndicator />
        <SyncPill />
        <SyncCenter />
        <ThemeProvider>
          <AppShell>{children}</AppShell>
        </ThemeProvider>
      </body>
    </html>
  );
}
