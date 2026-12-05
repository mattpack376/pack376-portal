import { requireSession } from "@/lib/authorize";
import PortalShell from "@/components/PortalShell";

export default async function AuthedPortalLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const session = await requireSession();
  return <PortalShell session={session}>{children}</PortalShell>;
}
