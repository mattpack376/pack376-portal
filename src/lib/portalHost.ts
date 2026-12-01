/** The portal's own web addresses. No server imports: the proxy uses this too. */
const PORTAL_HOSTS = ["portal.pack376nyc.org", "portal.localhost:3000"];

export function isPortalHost(host: string | null | undefined): boolean {
  return PORTAL_HOSTS.includes(host ?? "");
}
