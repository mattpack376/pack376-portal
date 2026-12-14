import type { Metadata, Viewport } from "next";
import { Baloo_2, Poppins } from "next/font/google";
import ChromeIosScrollReset from "@/components/ChromeIosScrollReset";
import FilteredAnalytics from "@/components/FilteredAnalytics";
import { getPublicBaseUrl } from "@/lib/appUrl";
import "./globals.css";

const baloo2 = Baloo_2({
  variable: "--font-display",
  subsets: ["latin"],
  weight: ["500", "700", "800"],
});

const poppins = Poppins({
  variable: "--font-body",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

export const metadata: Metadata = {
  metadataBase: new URL(getPublicBaseUrl()),
  title: "Pack 376 — Cub Scouts in Gravesend, Brooklyn NY",
  description:
    "Pack 376 is a Cub Scout pack based in Gravesend, Brooklyn, NY chartered by Our Lady of Grace, serving families from Bath Beach, Bensonhurst, Brighton Beach, Coney Island, Gravesend, Homecrest, Madison, Manhattan Beach, Mapleton, Midwood, Seagate, and Sheepshead Bay. All families welcome — boys and girls, kindergarten through 5th grade.",
  appleWebApp: {
    capable: true,
    title: "Pack 376",
    statusBarStyle: "black-translucent",
  },
};

export const viewport: Viewport = {
  themeColor: "#003f87",
  // With the black-translucent status bar above, a home-screen launch draws
  // the page under the iPhone status bar. "cover" is what makes Safari report
  // that area (env(safe-area-inset-*)), so the headers can pad out of it —
  // see .site-header / .portal-header in globals.css.
  viewportFit: "cover",
  // Light-only design: tells forced-dark Android browsers not to invert
  // form controls and cards (emits <meta name="color-scheme" content="light">).
  colorScheme: "light",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${baloo2.variable} ${poppins.variable}`}>
      <head>
        {/* Next's appleWebApp metadata only emits the unprefixed
            mobile-web-app-capable tag in this version — older iOS Safari
            (pre-16.4) needs the apple- prefixed one too for standalone mode. */}
        <meta name="apple-mobile-web-app-capable" content="yes" />
      </head>
      <body>
        {children}
        <ChromeIosScrollReset />
        <FilteredAnalytics />
      </body>
    </html>
  );
}
