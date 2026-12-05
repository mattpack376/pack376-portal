import { requireAdminSession } from "@/lib/authorize";

export default async function AdminReportsLayout({ children }: { children: React.ReactNode }) {
  await requireAdminSession();
  return <>{children}</>;
}
