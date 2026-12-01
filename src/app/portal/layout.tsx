import type { Metadata } from "next";

/**
 * The portal installs as its own app; see src/app/manifest.ts. The file's name
 * must not start with "portal": the proxy would ask for a sign-in, and browsers
 * fetch it without one.
 */
export const metadata: Metadata = {
  manifest: "/leader-app.webmanifest",
  appleWebApp: { capable: true, title: "Pack 376 Portal", statusBarStyle: "black-translucent" },
};

export default function PortalLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
