import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getPublicBaseUrl } from "@/lib/appUrl";
import { tripSiteByHost } from "@/lib/tripSites";

/**
 * Alerts and the installed app belong to one web address: a browser ties both
 * to the exact host they were set up on. The event subdomains serve every
 * public page too, so on those, send the visitor to the main site first.
 */
export async function requirePublicHost(path: string): Promise<void> {
  const host = (await headers()).get("host") ?? "";
  if (tripSiteByHost(host)) redirect(`${getPublicBaseUrl()}${path}`);
}
