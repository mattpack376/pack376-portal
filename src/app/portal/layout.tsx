import type { Metadata } from "next";

/** The portal installs as its own app; see src/app/manifest.ts. */
export const metadata: Metadata = {
  manifest: "/portal.webmanifest",
  appleWebApp: { capable: true, title: "Pack 376 Portal", statusBarStyle: "black-translucent" },
};

export default function PortalLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
