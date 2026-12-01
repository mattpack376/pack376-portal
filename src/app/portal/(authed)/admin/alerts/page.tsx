import { requireAdminSession } from "@/lib/authorize";
import { alertAudienceCounts, currentAlertDens } from "@/lib/alertDevices";
import { getSentAlerts } from "@/lib/alertsData";
import { deviceWord } from "@/lib/alertRules";
import { deleteAlertAction } from "@/lib/actions/alerts";
import { getPublicBaseUrl } from "@/lib/appUrl";
import { PACK_TIME_ZONE } from "@/lib/dateOnly";
import { isPushConfigured } from "@/lib/webPush";
import { isApnsConfigured } from "@/lib/apns";
import ConfirmSubmitButton from "@/components/ConfirmSubmitButton";
import SendAlertForm from "@/components/SendAlertForm";

// Sending runs inside the form's own request; see BATCH_DEADLINE_MS in alertSend.ts.
export const maxDuration = 60;

const sentAt = (date: Date) =>
  date.toLocaleString("en-US", { timeZone: PACK_TIME_ZONE, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

export default async function AlertsAdminPage() {
  const session = await requireAdminSession();
  const dens = await currentAlertDens();
  const [counts, sent] = await Promise.all([alertAudienceCounts(session.userId, dens), getSentAlerts()]);
  const signUpUrl = `${getPublicBaseUrl()}/alerts`;

  return (
    <>
      <div className="section-head">
        <div className="eyebrow">Admin</div>
        <h2>Pack Alerts</h2>
        <p>
          Send a notification to families&apos; phones. Families turn alerts on at{" "}
          <a href={signUpUrl} target="_blank" rel="noopener noreferrer">{signUpUrl.replace(/^https?:\/\//, "")}</a>.
        </p>
      </div>

      {isPushConfigured() || isApnsConfigured() ? (
        <SendAlertForm dens={dens} counts={counts} />
      ) : (
        <div className="info-card card-wide">
          <h3>Not switched on yet</h3>
          <p>Alerts need a signing key. Add VAPID_PRIVATE_KEY in Vercel, then redeploy. Steps are in docs/security-operations.md.</p>
        </div>
      )}

      <div className="info-card" style={{ marginTop: 20 }}>
        <h3>Sent Alerts</h3>
        {sent.length === 0 ? (
          <p>Nothing sent yet.</p>
        ) : (
          <ul className="app-list">
            {sent.map((alert) => (
              <li key={alert.id}>
                <strong>{alert.title}</strong>
                <span>{alert.body}</span>
                <span className="form-note">
                  {alert.audienceName} · {sentAt(alert.createdAt)} · {alert.sentByName} ·{" "}
                  {alert.finishedAt
                    ? `reached ${alert.deliveredCount} of ${deviceWord(alert.deviceCount)}`
                    : `sending to ${deviceWord(alert.deviceCount)} didn't finish; some may not have it`}
                </span>
                <form action={deleteAlertAction}>
                  <input type="hidden" name="id" value={alert.id} />
                  <ConfirmSubmitButton
                    className="btn btn-danger btn-small"
                    pendingLabel="Removing…"
                    message={`Remove the alert “${alert.title}” from this list and the app's home page? Phones that already got it keep it.`}
                  >
                    Remove
                  </ConfirmSubmitButton>
                </form>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
