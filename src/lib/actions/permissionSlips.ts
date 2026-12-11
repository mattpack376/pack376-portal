"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { assertAdmin } from "@/lib/authorize";
import { isRateLimited } from "@/lib/rateLimit";
import { getPublicBaseUrl } from "@/lib/appUrl";
import { recordAudit, changedFields } from "@/lib/audit";
import { formatLongDate } from "@/lib/dateOnly";
import { textField } from "@/lib/formValues";
import { isRequestKey } from "@/lib/requestKey";
import { generatePhotoConsentToken, isPhotoConsentTokenShape } from "@/lib/photoConsentTokens";
import { consentLinkRecipient, parentEmailOnFile } from "@/lib/photoConsentRecipients";
import { sendPermissionSlipLinkEmail, sendPermissionSlipLinkEmails } from "@/lib/email";
import { formatPhoneNumber } from "@/lib/phone";
import {
  MAX_SLIP_MEDICAL_LENGTH,
  MAX_SLIP_NAME_LENGTH,
  MAX_SLIP_PHONE_LENGTH,
  MAX_SLIP_TEXT_LENGTH,
  isSignatureDataUrl,
  isSlipRelationship,
  isUsablePhone,
  multiLineField,
  oneLineField,
} from "@/lib/permissionSlipRules";
import type { SendConsentEmailState, EmailAllConsentLinksState } from "@/lib/actions/photoConsent";

/*
 * Trip permission slips. The signing link's token works like a photo-consent
 * link's (same generator and shape check): unguessable, needs no sign-in,
 * and rotates once used. Setting slips up, emailing links and clearing a
 * signed slip are Admin-only.
 */

const INVALID_LINK = "This link isn't valid or has already been used. Ask your den leader for a new one.";
const STALE_PAGE = "This page is out of date. Reload it and try again.";
const SIGNED_OUT = "You've been signed out, so this didn't go through. Reload the page to sign in again.";

function slipLinkUrl(token: string) {
  return `${getPublicBaseUrl()}/permission/${token}`;
}

function eventPagePaths(eventId: string, registrationId?: string) {
  revalidatePath(`/portal/admin/events/${eventId}`);
  if (registrationId) revalidatePath(`/portal/admin/events/${eventId}/${registrationId}`);
  revalidatePath("/portal/parent");
  revalidatePath("/portal/roster/family-view");
  revalidatePath("/portal/my-family");
}

/** The slip row for a registration, made (with a fresh link) if there isn't one yet. */
async function ensureSlip(registrationId: string) {
  return prisma.permissionSlip.upsert({
    where: { registrationId },
    create: { registrationId, token: generatePhotoConsentToken() },
    update: {},
    select: { id: true, token: true, signedAt: true },
  });
}

// ---------------------------------------------------------------------------
// Admin: per-event settings
// ---------------------------------------------------------------------------

export type SlipSettingsResult = { error?: string };

/** The event page's Permission Slip card: the on/off switch and the words parents agree to. */
export async function updatePermissionSlipSettingsAction(formData: FormData): Promise<SlipSettingsResult> {
  const session = await getSession();
  if (!session) throw new Error("Not authorized.");
  assertAdmin(session);

  const eventId = textField(formData.get("eventId"));
  const required = textField(formData.get("permissionSlipRequired")) === "on";
  const text = multiLineField(String(formData.get("permissionSlipText") ?? ""));
  if (!eventId) return { error: "Missing event." };
  if (text.length > MAX_SLIP_TEXT_LENGTH) {
    return { error: `The permission text can be at most ${MAX_SLIP_TEXT_LENGTH} characters.` };
  }
  if (required && !text) return { error: "Write the permission text parents will sign before turning slips on." };

  const before = await prisma.event.findUnique({
    where: { id: eventId },
    select: { title: true, permissionSlipRequired: true, permissionSlipText: true },
  });
  if (!before) return { error: "This event no longer exists." };

  await prisma.event.update({
    where: { id: eventId },
    data: { permissionSlipRequired: required, permissionSlipText: text || null },
  });

  const details = changedFields({
    "Permission slip required": [before.permissionSlipRequired, required],
    "Permission text": [before.permissionSlipText, text || null],
  });
  if (details.length > 0) {
    await recordAudit(session, {
      action: "permissionSlip.settings",
      summary: `Updated the permission slip for “${before.title}”`,
      entityType: "Event",
      entityId: eventId,
      details,
    });
  }

  eventPagePaths(eventId);
  return {};
}

// ---------------------------------------------------------------------------
// Admin: links, emails, clearing
// ---------------------------------------------------------------------------

/** Makes a registration's signing link so it can be copied. */
export async function createPermissionSlipLinkAction(formData: FormData) {
  const session = await getSession();
  if (!session) throw new Error("Not authorized.");
  assertAdmin(session);

  const registrationId = textField(formData.get("registrationId"));
  const registration = await prisma.eventRegistration.findUnique({
    where: { id: registrationId },
    select: { eventId: true, event: { select: { permissionSlipRequired: true } } },
  });
  if (!registration) throw new Error("This registration no longer exists.");
  if (!registration.event.permissionSlipRequired) throw new Error("This event doesn't ask for permission slips.");
  await ensureSlip(registrationId);
  eventPagePaths(registration.eventId, registrationId);
}

/**
 * Emails one scout's signing link to a parent address on file, same rules as
 * the photo-consent Email Link button: the address on the button only picks
 * which stored parent email to use.
 */
export async function sendPermissionSlipLinkEmailAction(
  _prevState: SendConsentEmailState,
  formData: FormData,
): Promise<SendConsentEmailState> {
  const session = await getSession();
  if (!session) return { error: SIGNED_OUT };
  if (session.role !== "ADMIN") return { error: "Only Admins can email permission slips." };

  const registrationId = textField(formData.get("registrationId"));
  const requestedEmail = textField(formData.get("parentEmail"));
  const requestKey = textField(formData.get("requestKey"));
  if (!registrationId || !requestedEmail) return { error: "Missing scout or parent email." };
  if (!isRequestKey(requestKey)) return { error: STALE_PAGE };

  const registration = await prisma.eventRegistration.findUnique({
    where: { id: registrationId },
    select: {
      eventId: true,
      event: { select: { title: true, eventDate: true, permissionSlipRequired: true } },
      scout: {
        select: {
          firstName: true,
          lastName: true,
          denId: true,
          parents: { orderBy: { createdAt: "asc" }, select: { email: true } },
        },
      },
      permissionSlip: { select: { signedAt: true } },
    },
  });
  if (!registration) return { error: "This registration no longer exists." };
  if (!registration.event.permissionSlipRequired) return { error: "This event doesn't ask for permission slips." };
  if (registration.permissionSlip?.signedAt) return { error: "This slip is already signed." };

  const to = parentEmailOnFile(registration.scout.parents, requestedEmail);
  if (!to) return { error: "That address isn't a parent email on file for this scout. Reload the page and try again." };

  const slip = await ensureSlip(registrationId);
  const result = await sendPermissionSlipLinkEmail(to, {
    scoutFirstName: registration.scout.firstName,
    eventTitle: registration.event.title,
    eventDate: formatLongDate(registration.event.eventDate),
    url: slipLinkUrl(slip.token),
    requestKey,
  });

  const scoutName = `${registration.scout.firstName} ${registration.scout.lastName}`;
  if (result.sent || result.uncertain) {
    await recordAudit(session, {
      action: result.sent ? "permissionSlip.emailLink" : "permissionSlip.emailLinkUnconfirmed",
      summary: result.sent
        ? `Emailed ${scoutName}'s permission slip for “${registration.event.title}” to ${to}`
        : `Tried to email ${scoutName}'s permission slip for “${registration.event.title}” to ${to}, but Resend didn't confirm whether it went out`,
      entityType: "EventRegistration",
      entityId: registrationId,
      denId: registration.scout.denId,
    });
  }
  eventPagePaths(registration.eventId, registrationId);

  return {
    sent: result.sent,
    configured: result.configured,
    ...(result.uncertain ? { uncertain: true } : {}),
    ...(result.error ? { reason: result.error } : {}),
  };
}

/**
 * Email All Unsigned for one event: every registered, active scout without a
 * signed slip gets their own link at their first usable parent email (the
 * same choice as photo consent). The list is worked out here, never taken
 * from the form; `requestKey` makes a repeated press safe.
 */
export async function emailAllUnsignedSlipsAction(
  _prevState: EmailAllConsentLinksState,
  formData: FormData,
): Promise<EmailAllConsentLinksState> {
  const session = await getSession();
  if (!session) return { error: SIGNED_OUT };
  if (session.role !== "ADMIN") return { error: "Only Admins can email permission slips." };
  const eventId = textField(formData.get("eventId"));
  const requestKey = textField(formData.get("requestKey"));
  if (!eventId) return { error: "Missing event." };
  if (!isRequestKey(requestKey)) return { error: STALE_PAGE };

  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { title: true, eventDate: true, permissionSlipRequired: true },
  });
  if (!event) return { error: "This event no longer exists." };
  if (!event.permissionSlipRequired) return { error: "This event doesn't ask for permission slips." };

  const registrations = await prisma.eventRegistration.findMany({
    where: { eventId, scout: { active: true }, OR: [{ permissionSlip: null }, { permissionSlip: { signedAt: null } }] },
    // A fixed order, so a repeat of the same press builds the same batches.
    orderBy: { id: "asc" },
    select: {
      id: true,
      scout: {
        select: {
          firstName: true,
          lastName: true,
          denId: true,
          parents: { where: { email: { not: null } }, orderBy: { createdAt: "asc" }, select: { email: true } },
        },
      },
    },
  });
  const targets = registrations
    .map((r) => ({ ...r, email: consentLinkRecipient(r.scout.parents) }))
    .filter((r): r is typeof r & { email: string } => !!r.email);
  if (targets.length === 0) return { sent: 0, failed: 0, unconfirmed: 0, configured: true };

  const tokens = new Map<string, string>();
  for (const target of targets) tokens.set(target.id, (await ensureSlip(target.id)).token);

  const eventDate = formatLongDate(event.eventDate);
  const { sent, unconfirmed, listChanged, configured } = await sendPermissionSlipLinkEmails(
    targets.map((t) => ({
      to: t.email,
      scoutFirstName: t.scout.firstName,
      eventTitle: event.title,
      eventDate,
      url: slipLinkUrl(tokens.get(t.id)!),
    })),
    { requestKey },
  );

  for (const [i, t] of targets.entries()) {
    if (!sent[i] && !unconfirmed[i]) continue;
    await recordAudit(session, {
      action: sent[i] ? "permissionSlip.emailLink" : "permissionSlip.emailLinkUnconfirmed",
      summary: sent[i]
        ? `Emailed ${t.scout.firstName} ${t.scout.lastName}'s permission slip for “${event.title}” to ${t.email} (Email All)`
        : `Tried to email ${t.scout.firstName} ${t.scout.lastName}'s permission slip for “${event.title}” to ${t.email} (Email All), but Resend didn't confirm whether it went out`,
      entityType: "EventRegistration",
      entityId: t.id,
      denId: t.scout.denId,
    });
  }
  eventPagePaths(eventId);

  const sentCount = sent.filter(Boolean).length;
  const unconfirmedCount = unconfirmed.filter(Boolean).length;
  const listChangedCount = listChanged.filter(Boolean).length;
  return {
    sent: sentCount,
    unconfirmed: unconfirmedCount,
    listChanged: listChangedCount,
    failed: targets.length - sentCount - unconfirmedCount - listChangedCount,
    configured,
    repeatable: listChangedCount === 0,
  };
}

/**
 * Wipes a signed slip back to unsigned with a new link — for a correction or
 * a change of plans. What it said is gone afterwards; the audit entry keeps
 * who signed it and when.
 */
export async function clearPermissionSlipAction(formData: FormData) {
  const session = await getSession();
  if (!session) throw new Error("Not authorized.");
  assertAdmin(session);

  const registrationId = textField(formData.get("registrationId"));
  const slip = await prisma.permissionSlip.findUnique({
    where: { registrationId },
    select: {
      signedAt: true,
      signedByName: true,
      registration: {
        select: {
          eventId: true,
          event: { select: { title: true } },
          scout: { select: { firstName: true, lastName: true, denId: true } },
        },
      },
    },
  });
  if (!slip) return;

  await prisma.permissionSlip.update({
    where: { registrationId },
    data: {
      token: generatePhotoConsentToken(),
      signedAt: null,
      signedByName: null,
      signedRelationship: null,
      signatureImage: null,
      emergencyContactName: null,
      emergencyContactPhone: null,
      medicalNotes: null,
      permissionTextSigned: null,
    },
  });

  const { registration } = slip;
  await recordAudit(session, {
    action: "permissionSlip.clear",
    summary: `Cleared ${registration.scout.firstName} ${registration.scout.lastName}'s permission slip for “${registration.event.title}”${slip.signedAt ? ` (signed by ${slip.signedByName ?? "unknown"} on ${formatLongDate(slip.signedAt)})` : ""}`,
    entityType: "EventRegistration",
    entityId: registrationId,
    denId: registration.scout.denId,
  });
  eventPagePaths(registration.eventId, registrationId);
}

// ---------------------------------------------------------------------------
// Parents
// ---------------------------------------------------------------------------

/**
 * The Parent Dashboard's Sign button: opens the slip for one of the family's
 * own registrations, making its link first if needed. Only a PARENT login,
 * and only for a scout in its signed session.
 */
export async function openMyPermissionSlipAction(formData: FormData) {
  const session = await getSession();
  if (!session || session.role !== "PARENT") throw new Error("Not authorized.");

  const registrationId = textField(formData.get("registrationId"));
  const registration = await prisma.eventRegistration.findUnique({
    where: { id: registrationId },
    select: {
      scoutId: true,
      scout: { select: { active: true } },
      event: { select: { permissionSlipRequired: true } },
      permissionSlip: { select: { signedAt: true } },
    },
  });
  if (!registration || !session.scoutIds.includes(registration.scoutId) || !registration.scout.active) {
    throw new Error("Not authorized for this scout.");
  }
  if (!registration.event.permissionSlipRequired) throw new Error("This event doesn't ask for a permission slip.");
  if (registration.permissionSlip?.signedAt) redirect("/portal/parent");

  const slip = await ensureSlip(registrationId);
  // Absolute: the slip page is on the public site, and a root-relative path
  // from the portal subdomain would 404 there.
  redirect(slipLinkUrl(slip.token));
}

export type SlipField =
  | "emergencyContactName"
  | "emergencyContactPhone"
  | "medicalNotes"
  | "signedByName"
  | "signedRelationship"
  | "signature"
  | "agree";

export type SignSlipState = {
  error?: string;
  field?: SlipField;
  /** What was typed, sent back with an error (React resets an action form after every submit). The signature isn't: it's redrawn. */
  values?: Partial<Record<Exclude<SlipField, "signature" | "agree">, string>>;
  signed?: { name: string };
};

/**
 * Public — no session; the token authorizes it, like a photo-consent link.
 * Records the slip with a copy of the words signed and rotates the token in
 * one transaction, under a row lock, so a double tap records one signature
 * and the used link can't be reopened to read the medical notes.
 *
 * Not written to the AuditLog: that log records what portal staff change,
 * and this is a parent with no session. The slip itself is the record.
 */
export async function signPermissionSlipAction(_prev: SignSlipState, formData: FormData): Promise<SignSlipState> {
  const token = textField(formData.get("token"));
  const values = {
    emergencyContactName: oneLineField(String(formData.get("emergencyContactName") ?? "")).slice(0, MAX_SLIP_NAME_LENGTH),
    emergencyContactPhone: oneLineField(String(formData.get("emergencyContactPhone") ?? "")).slice(0, MAX_SLIP_PHONE_LENGTH),
    medicalNotes: multiLineField(String(formData.get("medicalNotes") ?? "")).slice(0, MAX_SLIP_MEDICAL_LENGTH),
    signedByName: oneLineField(String(formData.get("signedByName") ?? "")).slice(0, MAX_SLIP_NAME_LENGTH),
    signedRelationship: textField(formData.get("signedRelationship")),
  };
  const signature = String(formData.get("signature") ?? "");
  const refuse = (error: string, field?: SlipField): SignSlipState => ({
    error,
    field,
    values: { ...values, signedRelationship: isSlipRelationship(values.signedRelationship) ? values.signedRelationship : "" },
  });

  if (await isRateLimited("permission-slip", await headers())) {
    return refuse("Too many tries from this connection. Wait a few minutes, then submit again.");
  }
  if (!isPhotoConsentTokenShape(token)) return refuse(INVALID_LINK);
  if (!values.emergencyContactName) return refuse("Enter an emergency contact's name.", "emergencyContactName");
  if (!isUsablePhone(values.emergencyContactPhone)) {
    return refuse("Enter the emergency contact's phone number, with area code.", "emergencyContactPhone");
  }
  if (!values.signedByName) return refuse("Type your full name.", "signedByName");
  if (!isSlipRelationship(values.signedRelationship)) {
    return refuse("Choose Father, Mother or Guardian.", "signedRelationship");
  }
  if (textField(formData.get("agree")) !== "on") {
    return refuse("Tick the box to give permission.", "agree");
  }
  if (!isSignatureDataUrl(signature)) return refuse("Sign in the box with your finger or mouse.", "signature");
  const relationship = values.signedRelationship;

  const signed = await prisma.$transaction(
    async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "PermissionSlip" WHERE "token" = ${token} AND "signedAt" IS NULL FOR UPDATE`;
      if (!rows[0]) return false;
      const slip = await tx.permissionSlip.findUniqueOrThrow({
        where: { id: rows[0].id },
        select: { registration: { select: { event: { select: { permissionSlipRequired: true, permissionSlipText: true } } } } },
      });
      const { event } = slip.registration;
      if (!event.permissionSlipRequired || !event.permissionSlipText) return false;
      await tx.permissionSlip.update({
        where: { id: rows[0].id },
        data: {
          token: generatePhotoConsentToken(),
          signedAt: new Date(),
          signedByName: values.signedByName,
          signedRelationship: relationship,
          signatureImage: signature,
          emergencyContactName: values.emergencyContactName,
          emergencyContactPhone: formatPhoneNumber(values.emergencyContactPhone),
          medicalNotes: values.medicalNotes || null,
          permissionTextSigned: event.permissionSlipText,
        },
      });
      return true;
    },
    { timeout: 15000, maxWait: 10000 },
  );
  if (!signed) return refuse(INVALID_LINK);

  // No revalidatePath: it would re-render this page at once, and with the
  // token spent the parent would see "Link Invalid" instead of the thank-you.
  // The portal pages that show slips are rendered fresh on every request.
  return { signed: { name: values.signedByName } };
}
