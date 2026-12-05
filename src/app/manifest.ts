import type { MetadataRoute } from "next";

/**
 * The installable Pack 376 app, for families: it opens on /app. The portal
 * keeps its own (public/leader-app.webmanifest, linked by src/app/portal/layout.tsx),
 * so a leader's existing portal icon stays the portal.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/app",
    name: "Pack 376",
    short_name: "Pack 376",
    description: "Cub Scout Pack 376, Brooklyn, NY: calendar, rank requirements and pack alerts",
    start_url: "/app",
    scope: "/",
    display: "standalone",
    background_color: "#fff8ea",
    theme_color: "#003f87",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/cub-scout-emblem.png", sizes: "700x700", type: "image/png" },
      // Full-bleed versions for Android's round and squircle icon shapes.
      { src: "/icon-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
