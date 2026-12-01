"use server";

import { redirect } from "next/navigation";
import { clearSessionCookie } from "@/lib/auth";
import { endLeaderAlertsOnThisDevice } from "@/lib/alertDevices";

export async function logoutAction() {
  await endLeaderAlertsOnThisDevice();
  await clearSessionCookie();
  redirect("/portal/login");
}
