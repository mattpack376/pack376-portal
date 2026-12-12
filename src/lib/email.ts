import "server-only";
import { createHash } from "node:crypto";
import { Resend, type ErrorResponse } from "resend";
import { getAppBaseUrl, getPublicBaseUrl } from "@/lib/appUrl";
import { isValidEmail } from "@/lib/formValues";
import { BALANCE_KIND_LABELS, type BalanceItem, type BalanceTotals, type FamilyBalance } from "@/lib/balanceRules";
import {
  HOW_TO_PAY_TEXT,
  HOW_TO_PAY_TITLE,
  ZELLE_ADDRESS,
  ZELLE_QR_ALT,
  ZELLE_QR_HEIGHT,
  ZELLE_QR_PATH,
  ZELLE_QR_WIDTH,
} from "@/lib/paymentInstructions";

const FROM_ADDRESS = process.env.RESEND_FROM_ADDRESS || "Pack 376 Portal <onboarding@resend.dev>";

let client: Resend | null = null;
function getClient() {
  if (!process.env.RESEND_API_KEY) return null;
  if (!client) client = new Resend(process.env.RESEND_API_KEY);
  return client;
}

/** Whether a send would be attempted at all, so a caller can say so before saving anything. */
export function isEmailConfigured() {
  return !!process.env.RESEND_API_KEY;
}

/** How much of a provider's error message is kept; Resend's own are a sentence or two. */
export const MAX_EMAIL_ERROR_LENGTH = 500;

/**
 * Every sender's result. `configured` tells "no RESEND_API_KEY" apart from a
 * real failure; `error` is a short reason when a configured send didn't go
 * out (a refused address or link, or what Resend said). `uncertain` marks a
 * failure that doesn't prove nothing went out — see isUnconfirmedFailure.
 */
export type SendResult = { sent: boolean; configured: boolean; error?: string; uncertain?: boolean };

/** Error names as resend@6 defines them, so a misspelled one below fails the typecheck. */
type ResendErrorName = ErrorResponse["name"];

const UNCONFIRMED_ERROR_NAMES = new Set<string>([
  "application_error",
  "internal_server_error",
  "concurrent_idempotent_requests",
  "invalid_idempotent_request",
] satisfies ResendErrorName[]);

/** The refusals resend@6 names (its RESEND_ERROR_CODE_KEY), less the unconfirmed ones above. */
const REFUSAL_ERROR_NAMES = new Set<string>([
  "invalid_idempotency_key",
  "validation_error",
  "missing_api_key",
  "restricted_api_key",
  "invalid_api_key",
  "not_found",
  "method_not_allowed",
  "invalid_attachment",
  "invalid_from_address",
  "invalid_access",
  "invalid_parameter",
  "invalid_region",
  "missing_required_field",
  "monthly_quota_exceeded",
  "daily_quota_exceeded",
  "rate_limit_exceeded",
  "security_error",
] satisfies ResendErrorName[]);

/**
 * Whether an error Resend's SDK returned leaves open that the email went out
 * anyway. The SDK returns (rather than throws) a dropped connection as an
 * `application_error` with no status, so a network failure after Resend
 * accepted the email looks like any other error unless it's told apart here:
 * no answer, a server error (5xx), or a clash with an earlier request under
 * the same idempotency key all count as unconfirmed. A 4xx answer (a bad
 * address, a rate limit) means Resend didn't take the email. With no status
 * at all, only a refusal Resend's SDK names (its own checks, made before any
 * request) is definite; anything else is treated as unconfirmed, the safe
 * side, since a retry of it then reuses the same key.
 */
export function isUnconfirmedFailure(error: unknown): boolean {
  if (!error || typeof error !== "object") return true;
  const { name, statusCode } = error as { name?: unknown; statusCode?: unknown };
  if (typeof name === "string" && UNCONFIRMED_ERROR_NAMES.has(name)) return true;
  if (typeof statusCode === "number") return statusCode >= 500;
  return !(typeof name === "string" && REFUSAL_ERROR_NAMES.has(name));
}

/*
 * Everything put into an email's HTML that didn't come from this file — a
 * username, a scout's first name, a donor's name — is text, not markup:
 * staff type those values and they're stored as typed, so a name like
 * `<a href="…">` must show up as those characters, never as a link. Every
 * such value goes through escapeHtml, which is safe both between tags and
 * inside a double-quoted attribute.
 */
export function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * A stored value as one line of plain text, for a subject or a text part:
 * control characters and line breaks become a space, so a name can't start
 * a new paragraph (a fake "click here" line) or a new header of its own.
 * Nothing is entity-encoded — the text part shows the name exactly as typed.
 */
function oneLine(value: string) {
  return value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").trim();
}

/** Thrown by a builder handed a link this app didn't generate. */
export class UntrustedLinkError extends Error {
  constructor() {
    super("The link isn't one of this site's own addresses.");
    this.name = "UntrustedLinkError";
  }
}

/**
 * Only this site's own links go into an email: the portal and public hosts
 * from appUrl.ts (https in production; the local hosts in development). The
 * URL is parsed, so "https://pack376nyc.org@elsewhere.example" or
 * "javascript:" can't pass as ours, and its normalized form is what's used.
 */
function trustedAppLink(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UntrustedLinkError();
  }
  const ownOrigins = [getAppBaseUrl(), getPublicBaseUrl()].map((base) => new URL(base).origin);
  const httpsRequired = process.env.NODE_ENV === "production";
  if (
    !ownOrigins.includes(url.origin) ||
    url.username ||
    url.password ||
    (httpsRequired && url.protocol !== "https:")
  ) {
    throw new UntrustedLinkError();
  }
  return url.href;
}

export type EmailContent = { subject: string; html: string; text: string };

/**
 * The set-up / reset-password email: a one-time link that lets the account
 * holder set their own password — never a plaintext password itself.
 * Throws UntrustedLinkError for a link that isn't this site's.
 */
export function accountLinkEmail(opts: { username: string; url: string; isNewAccount: boolean }): EmailContent {
  const href = trustedAppLink(opts.url);
  const username = oneLine(opts.username);

  const subject = opts.isNewAccount
    ? "Set up your Pack 376 Portal account"
    : "Reset your Pack 376 Portal password";
  const lead = opts.isNewAccount
    ? "An account has been created for you on the Pack 376 Portal."
    : "A password reset was requested for your Pack 376 Portal account.";
  const expiryNote = opts.isNewAccount ? "This link expires in 48 hours" : "This link expires in 60 minutes";
  const actionLabel = opts.isNewAccount ? "Set your password" : "Choose a new password";

  return {
    subject,
    html: `
      <p>${lead}<br/><strong>Username:</strong> ${escapeHtml(username)}</p>
      <p><a href="${escapeHtml(href)}">${actionLabel}</a></p>
      <p>${expiryNote} and can only be used once. If you weren't expecting this, you can ignore this email.</p>
    `,
    // A plain-text alternative alongside html isn't just a nicety — mail
    // filters score HTML-only messages as more spam-like, and this domain is
    // still building sender reputation.
    text: `${lead}\nUsername: ${username}\n\n${actionLabel}: ${href}\n\n${expiryNote} and can only be used once. If you weren't expecting this, you can ignore this email.`,
  };
}

/**
 * The photo-consent email itself, shared by the one-scout and Email All sends.
 * After a parent submits, their link stops working (the token rotates), so the
 * email points them at their den leader for any later change rather than
 * promising they can reuse it. Throws UntrustedLinkError for a link that
 * isn't this site's.
 */
export function photoConsentEmail(scoutFirstName: string, url: string): EmailContent {
  const href = trustedAppLink(url);
  const name = oneLine(scoutFirstName);
  return {
    subject: `Photo consent form for ${name} — Pack 376`,
    html: `
      <p>Pack 376 is asking for your permission to use photos of <strong>${escapeHtml(name)}</strong> on Instagram/Facebook, the pack website, and printed event/recruitment fliers.</p>
      <p><a href="${escapeHtml(href)}">Fill out the photo consent form</a></p>
      <p>You can choose to consent or decline for each one separately. If you need to change your answers after submitting, just let your den leader know.</p>
    `,
    // See the note in accountLinkEmail — a plain-text part helps spam
    // scoring, which matters while this domain is still building reputation.
    text: `Pack 376 is asking for your permission to use photos of ${name} on Instagram/Facebook, the pack website, and printed event/recruitment fliers.\n\nFill out the photo consent form: ${href}\n\nYou can choose to consent or decline for each one separately. If you need to change your answers after submitting, just let your den leader know.`,
  };
}

/**
 * A scout's permission-slip signing link for one event. The link opens the
 * slip itself; nothing private is in the email. Throws UntrustedLinkError
 * for a link that isn't this site's.
 */
export function permissionSlipEmail(opts: {
  scoutFirstName: string;
  eventTitle: string;
  eventDate: string;
  url: string;
}): EmailContent {
  const href = trustedAppLink(opts.url);
  const name = oneLine(opts.scoutFirstName);
  const event = oneLine(opts.eventTitle);
  const when = oneLine(opts.eventDate);
  return {
    subject: `Permission slip for ${name}: ${event} — Pack 376`,
    html: `
      <p><strong>${escapeHtml(name)}</strong> is signed up for <strong>${escapeHtml(event)}</strong> on ${escapeHtml(when)}. Please read and sign the permission slip before the trip.</p>
      <p><a href="${escapeHtml(href)}">Read and sign the permission slip</a></p>
      <p>It takes a minute on your phone: you'll add an emergency contact and any allergies or medications, then sign with your finger. The link works once; if you need to change something after signing, let your den leader know.</p>
    `,
    // See the note in accountLinkEmail — a plain-text part helps spam scoring.
    text: `${name} is signed up for ${event} on ${when}. Please read and sign the permission slip before the trip.\n\nRead and sign the permission slip: ${href}\n\nIt takes a minute on your phone: you'll add an emergency contact and any allergies or medications, then sign with your finger. The link works once; if you need to change something after signing, let your den leader know.`,
  };
}

/**
 * Emails one permission-slip link. Same contract and idempotency handling as
 * sendPhotoConsentLinkEmail.
 */
export async function sendPermissionSlipLinkEmail(
  to: string,
  opts: { scoutFirstName: string; eventTitle: string; eventDate: string; url: string; requestKey?: string }
): Promise<SendResult> {
  if (!isEmailConfigured()) return { sent: false, configured: false };
  let content: EmailContent;
  try {
    content = permissionSlipEmail(opts);
  } catch (error) {
    console.error("sendPermissionSlipLinkEmail refused its link:", describeError(error));
    return { sent: false, configured: true, error: describeError(error) };
  }
  const idempotencyKey = opts.requestKey
    ? `pack376-slip-link/${opts.requestKey}/${fingerprint({ from: FROM_ADDRESS, to, ...content })}`
    : undefined;
  const result = await deliver({ to, ...content, idempotencyKey });
  if (result.error) console.error(`sendPermissionSlipLinkEmail failed for ${oneLine(to)}:`, result.error);
  return result;
}

/** The receipt email's words; the receipt itself is the attached PDF. */
export function receiptEmail(opts: { isDonation: boolean; receivedFrom: string; amountLabel: string }): EmailContent {
  const receivedFrom = oneLine(opts.receivedFrom);
  const noun = opts.isDonation ? "donation" : "payment";
  const intro = `Thank you for your ${opts.amountLabel} ${noun} to Cub Scout Pack 376. Your receipt is attached as a PDF; please keep it for your records.`;
  return {
    subject: `Your Pack 376 ${noun} receipt`,
    html: `<p>Hello ${escapeHtml(receivedFrom)},</p><p>${escapeHtml(intro)}</p><p>Cub Scout Pack 376</p>`,
    // See the note in accountLinkEmail — a plain-text part helps spam scoring.
    text: `Hello ${receivedFrom},\n\n${intro}\n\nCub Scout Pack 376`,
  };
}

/** One line of the weekly Training & Registration email. */
export type TrainingDigestLine = {
  what: string;
  name: string;
  detail: string;
  when: string;
  expired: boolean;
  /** Which section of the email it goes in. */
  group: "leader" | "scout";
};

/**
 * The weekly Training & Registration email to Admins: what has expired and
 * what runs out soon — leaders first, then scouts, each in its own section —
 * with a link to the tracker. Dates and names only.
 */
export function trainingDigestEmail(opts: {
  lines: TrainingDigestLine[];
  notSet: { leaders: number; scouts: number };
  soonDays: number;
}): EmailContent {
  const href = trustedAppLink(`${getAppBaseUrl()}/portal/admin/training`);
  const expiredCount = opts.lines.filter((l) => l.expired).length;
  const soonCount = opts.lines.length - expiredCount;
  const subject = `Training & Registration: ${expiredCount} expired, ${soonCount} expiring soon — Pack 376`;
  const label = (l: TrainingDigestLine) =>
    `${oneLine(l.name)}${l.detail ? ` (${oneLine(l.detail)})` : ""} — ${oneLine(l.what)} ${l.expired ? "expired" : "expires"} ${oneLine(l.when)}`;
  const soonTitle = `Expiring in the next ${opts.soonDays} days`;
  const sections = (
    [
      ["leader", "Committee & Leaders"],
      ["scout", "Scouts"],
    ] as const
  )
    .map(([group, heading]) => {
      const lines = opts.lines.filter((l) => l.group === group);
      return {
        heading,
        parts: [
          ["Expired", lines.filter((l) => l.expired)],
          [soonTitle, lines.filter((l) => !l.expired)],
        ] as const,
        empty: lines.length === 0,
      };
    })
    .filter((s) => !s.empty);
  const html = sections
    .map(
      (s) =>
        `<h3>${escapeHtml(s.heading)}</h3>` +
        s.parts
          .filter(([, lines]) => lines.length > 0)
          .map(
            ([title, lines]) =>
              `<p><strong>${escapeHtml(title)}</strong></p><ul>${lines.map((l) => `<li>${escapeHtml(label(l))}</li>`).join("")}</ul>`,
          )
          .join(""),
    )
    .join("");
  const text = sections
    .map(
      (s) =>
        `${s.heading.toUpperCase()}\n\n` +
        s.parts
          .filter(([, lines]) => lines.length > 0)
          .map(([title, lines]) => `${title}\n${lines.map((l) => `- ${label(l)}`).join("\n")}\n\n`)
          .join(""),
    )
    .join("");
  const notSetParts = [
    opts.notSet.leaders > 0
      ? `${opts.notSet.leaders} leader date${opts.notSet.leaders === 1 ? "" : "s"}`
      : "",
    opts.notSet.scouts > 0
      ? `${opts.notSet.scouts} scout registration${opts.notSet.scouts === 1 ? "" : "s"}`
      : "",
  ].filter(Boolean);
  const notSetTotal = opts.notSet.leaders + opts.notSet.scouts;
  const notSetNote =
    notSetParts.length > 0
      ? `${notSetParts.join(" and ")} ${notSetTotal === 1 ? "hasn't" : "haven't"} been entered yet.`
      : "";
  const intro = "Here's this week's check of leaders' Youth Protection and registration, and scouts' registration.";
  const footer =
    "You get this because you're a Pack 376 Portal Admin. It's sent on Mondays only when something needs attention.";
  return {
    subject,
    html: `
      <p>${escapeHtml(intro)}</p>
      ${html}
      ${notSetNote ? `<p>${escapeHtml(notSetNote)}</p>` : ""}
      <p><a href="${escapeHtml(href)}">Open Training &amp; Registration</a></p>
      <p>${escapeHtml(footer)}</p>
    `,
    text: `${intro}\n\n${text}${notSetNote ? `${notSetNote}\n\n` : ""}Open Training & Registration: ${href}\n\n${footer}`,
  };
}

/**
 * Sends the weekly digest to one Admin. Never throws; `idempotencyKey` keeps
 * a retried cron run from sending the same week twice.
 */
export async function sendTrainingDigestEmail(
  to: string,
  content: EmailContent,
  idempotencyKey: string,
): Promise<SendResult> {
  if (!isEmailConfigured()) return { sent: false, configured: false };
  const result = await deliver({ to, ...content, idempotencyKey });
  if (result.error) console.error(`sendTrainingDigestEmail failed for ${oneLine(to)}:`, result.error);
  return result;
}

/** $1,234.50 */
function money(cents: number) {
  return (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

/** "Oct 31, 2026" from YYYY-MM-DD. */
function shortDate(iso: string) {
  return new Date(`${iso}T00:00:00.000Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** One balance line as text: "Halloween Pack Night (Oct 31, 2026) — $15.00 (of $25.00; $10.00 paid)". */
function balanceLine(item: BalanceItem) {
  const when = item.date ? ` (${shortDate(item.date)})` : "";
  const partial = item.paidCents > 0 ? ` (of ${money(item.owedCents)}; ${money(item.paidCents)} paid)` : "";
  return `${oneLine(item.label)}${when} — ${money(item.remainingCents)}${partial}`;
}

/** Each scout's lines, then the family's other ones, as titled groups. */
function familySections(family: FamilyBalance) {
  return [
    ...family.scouts.map((s) => ({ title: `${oneLine(s.firstName)} ${oneLine(s.lastName)}`, items: s.items })),
    ...(family.otherItems.length > 0 ? [{ title: "Guests and trips", items: family.otherItems }] : []),
  ];
}

/**
 * The family balance reminder: what each scout (and the family's guests and
 * trip sign-ups) still owes, the family total, and the Parent Dashboard's How
 * to Pay instructions with the Zelle QR code. The QR is a plain <img> on the
 * public site's address, since email clients won't show attached or relative
 * images reliably; the text part carries the Zelle address instead.
 */
export function familyBalanceReminderEmail(family: FamilyBalance): EmailContent {
  const qrSrc = trustedAppLink(`${getPublicBaseUrl()}${ZELLE_QR_PATH}`);
  const greetingNames = family.parentNames.length > 0 ? family.parentNames.map(oneLine).join(" and ") : `${oneLine(family.name)} family`;
  const intro =
    "This is a friendly reminder from Cub Scout Pack 376 of what's still open for your family. If you've paid recently, thank you — it may not be recorded yet.";
  const total = `Family total due: ${money(family.totalCents)}`;
  const sections = familySections(family);
  const cell = "padding:6px 8px;border-bottom:1px solid #e4e0d6;vertical-align:top;";
  const htmlSections = sections
    .map(
      (section) =>
        `<h3 style="margin:18px 0 6px;font-size:16px;">${escapeHtml(section.title)}</h3>` +
        `<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;max-width:560px;font-size:15px;">` +
        section.items
          .map((item) => {
            const when = item.date ? ` <span style="color:#666;">(${escapeHtml(shortDate(item.date))})</span>` : "";
            const partial =
              item.paidCents > 0
                ? `<br><span style="color:#666;font-size:13px;">of ${escapeHtml(money(item.owedCents))}; ${escapeHtml(money(item.paidCents))} paid</span>`
                : "";
            return `<tr><td style="${cell}">${escapeHtml(oneLine(item.label))}${when}</td><td style="${cell}text-align:right;white-space:nowrap;"><strong>${escapeHtml(money(item.remainingCents))}</strong>${partial}</td></tr>`;
          })
          .join("") +
        `</table>`,
    )
    .join("");
  const textSections = sections
    .map((section) => `${section.title}\n${section.items.map((item) => `- ${balanceLine(item)}`).join("\n")}`)
    .join("\n\n");
  const footer = "Questions about a balance? Ask Dianaliz or Matt at any meeting.";
  return {
    subject: `Pack 376 balance reminder: ${money(family.totalCents)} due`,
    html: `
      <p>Hello ${escapeHtml(greetingNames)},</p>
      <p>${escapeHtml(intro)}</p>
      ${htmlSections}
      <p style="font-size:17px;margin-top:16px;"><strong>${escapeHtml(total)}</strong></p>
      <h3 style="margin:22px 0 6px;font-size:16px;">${escapeHtml(HOW_TO_PAY_TITLE)}</h3>
      <p>${escapeHtml(HOW_TO_PAY_TEXT)}</p>
      <p><img src="${escapeHtml(qrSrc)}" alt="${escapeHtml(ZELLE_QR_ALT)}" width="${ZELLE_QR_WIDTH}" height="${ZELLE_QR_HEIGHT}" style="display:block;border:0;"></p>
      <p><strong>Zelle:</strong> ${escapeHtml(ZELLE_ADDRESS)}</p>
      <p>${escapeHtml(footer)}</p>
      <p>Cub Scout Pack 376</p>
    `,
    text: `Hello ${greetingNames},\n\n${intro}\n\n${textSections}\n\n${total}\n\n${HOW_TO_PAY_TITLE.toUpperCase()}\n${HOW_TO_PAY_TEXT}\nZelle: ${ZELLE_ADDRESS}\nZelle QR code: ${qrSrc}\n\n${footer}\n\nCub Scout Pack 376`,
  };
}

/**
 * The every-other-Thursday email to Admins: every family that owes, with each
 * line, the family total, and who a reminder would go to — or that no usable
 * parent email is on file — plus a link to the Balances & Reminders page.
 */
export function balanceSummaryEmail(opts: {
  families: FamilyBalance[];
  totals: BalanceTotals;
  lastReminded: Map<string, Date>;
}): EmailContent {
  const href = trustedAppLink(`${getAppBaseUrl()}/portal/admin/balances`);
  const { totals } = opts;
  const familiesLabel = `${totals.families} ${totals.families === 1 ? "family" : "families"}`;
  const subject = `Balances: ${familiesLabel} owe ${money(totals.totalCents)} — Pack 376`;
  const kinds = (Object.keys(BALANCE_KIND_LABELS) as (keyof typeof BALANCE_KIND_LABELS)[])
    .filter((kind) => totals.byKind[kind] > 0)
    .map((kind) => `${BALANCE_KIND_LABELS[kind]} ${money(totals.byKind[kind])}`)
    .join(" · ");
  const overview =
    totals.families === 0
      ? "Nobody owes the pack anything right now."
      : `${familiesLabel} owe ${money(totals.totalCents)} in all${kinds ? ` (${kinds})` : ""}.`;
  const noEmail =
    totals.familiesWithoutEmail > 0
      ? `${totals.familiesWithoutEmail} ${totals.familiesWithoutEmail === 1 ? "family has" : "families have"} no usable parent email on file, so a reminder can't be emailed to them.`
      : "";
  const remindedLabel = (family: FamilyBalance) => {
    const at = opts.lastReminded.get(family.key);
    return at
      ? `Last reminded ${at.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" })}`
      : "Not reminded yet";
  };
  const to = (family: FamilyBalance) => (family.emails.length > 0 ? family.emails.join(", ") : "No email on file");
  const html = opts.families
    .map((family) => {
      const lines = familySections(family)
        .flatMap((section) => section.items.map((item) => `${section.title}: ${balanceLine(item)}`))
        .map((line) => `<li>${escapeHtml(line)}</li>`)
        .join("");
      return `<p style="margin:14px 0 4px;"><strong>${escapeHtml(oneLine(family.name))} — ${escapeHtml(money(family.totalCents))}</strong><br><span style="color:#666;font-size:13px;">${escapeHtml(to(family))} · ${escapeHtml(remindedLabel(family))}</span></p><ul style="margin-top:4px;">${lines}</ul>`;
    })
    .join("");
  const text = opts.families
    .map((family) => {
      const lines = familySections(family)
        .flatMap((section) => section.items.map((item) => `- ${section.title}: ${balanceLine(item)}`))
        .join("\n");
      return `${oneLine(family.name)} — ${money(family.totalCents)}\n${to(family)} · ${remindedLabel(family)}\n${lines}`;
    })
    .join("\n\n");
  const footer =
    "You get this because you're a Pack 376 Portal Admin. It's sent every other Thursday when someone owes. Reminders go to families only when an Admin presses Send on the Balances & Reminders page.";
  return {
    subject,
    html: `
      <p>${escapeHtml(overview)}</p>
      ${noEmail ? `<p>${escapeHtml(noEmail)}</p>` : ""}
      ${html}
      <p><a href="${escapeHtml(href)}">Open Balances &amp; Reminders</a></p>
      <p>${escapeHtml(footer)}</p>
    `,
    text: `${overview}\n\n${noEmail ? `${noEmail}\n\n` : ""}${text}${text ? "\n\n" : ""}Open Balances & Reminders: ${href}\n\n${footer}`,
  };
}

/**
 * Sends the Admin balance summary to one Admin. Never throws; the cron's
 * `idempotencyKey` (the day plus the address) keeps a retried run from
 * sending twice.
 */
export async function sendBalanceSummaryEmail(
  to: string,
  content: EmailContent,
  idempotencyKey: string,
): Promise<SendResult> {
  if (!isEmailConfigured()) return { sent: false, configured: false };
  const result = await deliver({ to, ...content, idempotencyKey });
  if (result.error) console.error(`sendBalanceSummaryEmail failed for ${oneLine(to)}:`, result.error);
  return result;
}

/**
 * Family balance reminders, one email per parent address, through the same
 * batch send as Email All (see sendPhotoConsentLinkEmails for the outcome
 * rules). `requestKey` here is made from the day and the emails themselves
 * (balanceReminderSend.ts), so pressing Send again — by anyone, the same day,
 * with nothing changed — is recognized by Resend and sends nothing new.
 */
export async function sendFamilyBalanceReminderEmails(
  messages: { to: string; family: FamilyBalance }[],
  opts: { requestKey: string },
): Promise<BatchSendResult> {
  return sendLinkEmailBatch(
    "sendFamilyBalanceReminderEmails",
    "pack376-balance-reminders",
    messages.map((m) => ({ to: m.to, build: () => familyBalanceReminderEmail(m.family) })),
    opts,
  );
}

/** A provider error (returned or thrown) as one short line to store and show. */
function describeError(error: unknown): string {
  const raw =
    error && typeof error === "object" && "message" in error && typeof error.message === "string"
      ? error.message
      : String(error);
  const line = oneLine(raw) || "Unknown error";
  return line.length > MAX_EMAIL_ERROR_LENGTH ? `${line.slice(0, MAX_EMAIL_ERROR_LENGTH - 1)}…` : line;
}

const NOT_ONE_ADDRESS = "The address isn't a single valid email address.";

/**
 * One plain mailbox that can go on an email: isValidEmail's shape (no list,
 * display name, spaces or anything over 254 characters) and no control
 * characters either, which that pattern alone lets through.
 */
export function isDeliverableAddress(value: string) {
  return isValidEmail(value) && !/[\u0000-\u001f\u007f-\u009f]/.test(value);
}

type Outgoing = EmailContent & {
  to: string;
  bcc?: string;
  replyTo?: string;
  attachments?: { filename: string; content: Buffer }[];
  /**
   * Sent to Resend as its Idempotency-Key: the same key within 24 hours
   * returns the first send's result instead of sending again.
   */
  idempotencyKey?: string;
};

/**
 * Hands one message to Resend. Never throws. The recipient must be one plain
 * mailbox (see isDeliverableAddress) — checked here, not only by the forms,
 * because some of these addresses come from stored records rather than what
 * was just typed.
 */
async function deliver(message: Outgoing): Promise<SendResult> {
  const resend = getClient();
  if (!resend) return { sent: false, configured: false };
  if (!isDeliverableAddress(message.to)) return { sent: false, configured: true, error: NOT_ONE_ADDRESS };
  if (message.bcc !== undefined && !isDeliverableAddress(message.bcc)) {
    return { sent: false, configured: true, error: "The copy (BCC) address isn't a single valid email address." };
  }

  try {
    const { error } = await resend.emails.send(
      {
        from: FROM_ADDRESS,
        to: message.to,
        ...(message.bcc ? { bcc: message.bcc } : {}),
        ...(message.replyTo ? { replyTo: message.replyTo } : {}),
        subject: message.subject,
        html: message.html,
        text: message.text,
        ...(message.attachments ? { attachments: message.attachments } : {}),
      },
      message.idempotencyKey ? { idempotencyKey: message.idempotencyKey } : undefined
    );
    if (error) {
      return { sent: false, configured: true, error: describeError(error), uncertain: isUnconfirmedFailure(error) };
    }
    return { sent: true, configured: true };
  } catch (error) {
    // The SDK doesn't normally throw, so this is something unexpected after
    // the request may already have reached Resend.
    return { sent: false, configured: true, error: describeError(error), uncertain: true };
  }
}

/**
 * Emails a one-time link that lets the account holder set their own password.
 * Returns { sent: false } without throwing whenever RESEND_API_KEY isn't
 * configured (local dev, or before the pack sets one up), the address or link
 * is refused, or the send fails, so callers can fall back to showing the link
 * on screen for the admin to relay manually.
 */
export async function sendAccountLinkEmail(
  to: string,
  opts: { username: string; url: string; isNewAccount: boolean }
): Promise<{ sent: boolean }> {
  if (!isEmailConfigured()) return { sent: false };
  let content: EmailContent;
  try {
    content = accountLinkEmail(opts);
  } catch (error) {
    console.error("sendAccountLinkEmail refused its link:", describeError(error));
    return { sent: false };
  }
  const result = await deliver({ to, ...content });
  if (result.error) console.error(`sendAccountLinkEmail failed for ${oneLine(to)}:`, result.error);
  return { sent: result.sent };
}

/**
 * Emails a scout's photo-consent link to a parent. Same graceful fallback as
 * sendAccountLinkEmail: returns { sent: false } without throwing when
 * RESEND_API_KEY isn't configured, so the caller can fall back to showing the
 * link on screen for the leader to relay manually. `configured` distinguishes
 * that case from a real failure (bad address, API error, etc.) so the UI
 * doesn't tell an admin to "configure" something that already is — the
 * actual error is logged server-side either way since Resend errors used to
 * vanish silently here. `uncertain` marks a failure that may have gone out
 * anyway (see isUnconfirmedFailure).
 *
 * `requestKey` is the press this send is for (see requestKey.ts). Resend's
 * Idempotency-Key is that key plus a fingerprint of the email itself, so a
 * repeat of the same press with the same email gets the first result back
 * rather than a second copy, while one whose email has changed since (a new
 * link, a corrected name) goes out as the new email it is — rather than being
 * refused for reusing the key, which would leave every later repeat refused
 * the same way.
 */
export async function sendPhotoConsentLinkEmail(
  to: string,
  opts: { scoutFirstName: string; url: string; requestKey?: string }
): Promise<SendResult> {
  if (!isEmailConfigured()) return { sent: false, configured: false };
  let content: EmailContent;
  try {
    content = photoConsentEmail(opts.scoutFirstName, opts.url);
  } catch (error) {
    console.error("sendPhotoConsentLinkEmail refused its link:", describeError(error));
    return { sent: false, configured: true, error: describeError(error) };
  }
  const idempotencyKey = opts.requestKey
    ? `pack376-consent-link/${opts.requestKey}/${fingerprint({ from: FROM_ADDRESS, to, ...content })}`
    : undefined;
  const result = await deliver({ to, ...content, idempotencyKey });
  if (result.error) console.error(`sendPhotoConsentLinkEmail failed for ${oneLine(to)}:`, result.error);
  return result;
}

/** A short digest of a message, for telling one email from another in an idempotency key. */
function fingerprint(message: Record<string, string>) {
  return createHash("sha256").update(JSON.stringify(message)).digest("hex").slice(0, 32);
}

// Resend's batch endpoint takes at most 100 emails per request.
const BATCH_LIMIT = 100;

export type BatchSendResult = {
  /** sent[i]: messages[i] went out. */
  sent: boolean[];
  /**
   * unconfirmed[i]: Resend didn't say whether messages[i] went out (no
   * answer, a server error), so it may have. Neither flag set means it
   * certainly didn't: a refused address or link, or a refusal from Resend.
   */
  unconfirmed: boolean[];
  /**
   * listChanged[i]: this request sent nothing to messages[i], because Resend
   * refused its batch: the press's key had already been used for a batch with
   * a different list of emails (a family answered, or was added, since that
   * try). Whether that earlier try reached messages[i] is the earlier try's
   * own outcome — it may have, if they were on that list, or they may never
   * have been emailed at all. Repeating the request under the same key will
   * only be refused again.
   */
  listChanged: boolean[];
  configured: boolean;
};

/**
 * Email All: each family's own consent link, through Resend's batch endpoint
 * rather than one request per email — Resend rate-limits individual sends to
 * a few per second, which a whole pack's worth would trip. A message with a
 * refused address or link is left out (and reported as not sent) rather than
 * sinking the batch, and "permissive" validation does the same for one
 * Resend turns down.
 *
 * A batch that fails as a whole is told apart the same way as a single send
 * (isUnconfirmedFailure): a refusal means none of it went out; no answer or a
 * server error leaves every email in it unconfirmed. With `requestKey` (the
 * press this is for), each batch carries an Idempotency-Key — the key and the
 * batch's number — so repeating the same press gets each batch's first
 * result back instead of a second copy for every family. The key isn't tied
 * to the list: if the list has changed since (a family answered, so its link
 * changed), Resend refuses the batch rather than emailing everyone in it
 * again. That refusal sent nothing, so its emails are reported as
 * `listChanged` rather than unconfirmed: some of those families may never
 * have been emailed by any try.
 */
export async function sendPhotoConsentLinkEmails(
  messages: { to: string; scoutFirstName: string; url: string }[],
  opts: { requestKey?: string } = {}
): Promise<BatchSendResult> {
  return sendLinkEmailBatch(
    "sendPhotoConsentLinkEmails",
    "pack376-consent-all",
    messages.map((m) => ({ to: m.to, build: () => photoConsentEmail(m.scoutFirstName, m.url) })),
    opts,
  );
}

/**
 * Email All for permission slips: each family's own signing link, with the
 * same batching, idempotency and outcome reporting as the photo-consent one.
 */
export async function sendPermissionSlipLinkEmails(
  messages: { to: string; scoutFirstName: string; eventTitle: string; eventDate: string; url: string }[],
  opts: { requestKey?: string } = {}
): Promise<BatchSendResult> {
  return sendLinkEmailBatch(
    "sendPermissionSlipLinkEmails",
    "pack376-slip-all",
    messages.map((m) => ({ to: m.to, build: () => permissionSlipEmail(m) })),
    opts,
  );
}

/**
 * The batch send behind each Email All (see sendPhotoConsentLinkEmails for
 * the outcome rules). `label` names the caller in logs; `keyPrefix` keeps one
 * feature's idempotency keys apart from another's.
 */
async function sendLinkEmailBatch(
  label: string,
  keyPrefix: string,
  messages: { to: string; build: () => EmailContent }[],
  opts: { requestKey?: string }
): Promise<BatchSendResult> {
  const resend = getClient();
  const none = () => messages.map(() => false);
  if (!resend) return { sent: none(), unconfirmed: none(), listChanged: none(), configured: false };

  const sent = none();
  const unconfirmed = none();
  const listChanged = none();
  const ready: { index: number; to: string; content: EmailContent }[] = [];
  for (const [index, m] of messages.entries()) {
    if (!isDeliverableAddress(m.to)) {
      console.error(`${label} skipped ${oneLine(m.to)}:`, NOT_ONE_ADDRESS);
      continue;
    }
    try {
      ready.push({ index, to: m.to, content: m.build() });
    } catch (error) {
      console.error(`${label} skipped ${oneLine(m.to)}:`, describeError(error));
    }
  }

  for (let start = 0; start < ready.length; start += BATCH_LIMIT) {
    const chunk = ready.slice(start, start + BATCH_LIMIT);
    const markAll = (flags: boolean[]) => chunk.forEach((m) => (flags[m.index] = true));
    const idempotencyKey = opts.requestKey ? `${keyPrefix}/${opts.requestKey}/${start / BATCH_LIMIT + 1}` : undefined;
    let response;
    try {
      response = await resend.batch.send(
        chunk.map((m) => ({ from: FROM_ADDRESS, to: m.to, ...m.content })),
        { batchValidation: "permissive", ...(idempotencyKey ? { idempotencyKey } : {}) }
      );
    } catch (error) {
      // The SDK doesn't normally throw, so this is something unexpected after
      // the request may already have reached Resend.
      console.error(`${label} batch failed:`, describeError(error));
      markAll(unconfirmed);
      continue;
    }
    const { data, error } = response;
    if (error) {
      console.error(`${label} batch failed:`, describeError(error));
      // Checked before isUnconfirmedFailure, which counts this name as
      // unconfirmed: for a batch keyed by its number, the clash is with an
      // earlier batch of other emails, and this request itself sent nothing.
      if (error.name === "invalid_idempotent_request") markAll(listChanged);
      else if (isUnconfirmedFailure(error)) markAll(unconfirmed);
      continue;
    }
    if (!data) {
      // An answer with neither a result nor an error says nothing either way.
      console.error(`${label} batch failed: Resend returned no result.`);
      markAll(unconfirmed);
      continue;
    }
    const errors = data.errors ?? [];
    const failed = new Set(errors.map((e) => e.index));
    for (const e of errors) {
      console.error(`${label} failed for ${chunk[e.index]?.to}:`, e.message);
    }
    chunk.forEach((m, i) => {
      if (!failed.has(i)) sent[m.index] = true;
    });
  }

  return { sent, unconfirmed, listChanged, configured: true };
}

/**
 * Emails a receipt PDF. Same contract as the other senders: never throws,
 * `configured` tells "no RESEND_API_KEY" apart from a real send failure so
 * the admin is pointed at the Download button in the first case only, and
 * `error` says why a configured send didn't go out. A reply-to that isn't one
 * plain address is left off rather than failing the receipt; the records
 * copy (bcc) is never dropped silently — the send fails instead.
 */
export async function sendReceiptEmail(
  to: string,
  opts: {
    isDonation: boolean;
    receivedFrom: string;
    amountLabel: string;
    filename: string;
    pdf: Uint8Array;
    bcc?: string;
    replyTo?: string;
    idempotencyKey?: string;
  }
): Promise<SendResult> {
  if (!isEmailConfigured()) return { sent: false, configured: false };
  const result = await deliver({
    to,
    ...receiptEmail(opts),
    bcc: opts.bcc,
    replyTo: opts.replyTo && isDeliverableAddress(opts.replyTo) ? opts.replyTo : undefined,
    attachments: [{ filename: opts.filename, content: Buffer.from(opts.pdf) }],
    idempotencyKey: opts.idempotencyKey,
  });
  if (result.error) console.error(`sendReceiptEmail failed for ${oneLine(to)}:`, result.error);
  return result;
}
