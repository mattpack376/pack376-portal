import { requireAdminSession } from "@/lib/authorize";
import { listAlertDevices, listRemovedAppDevices, type AlertDeviceRow } from "@/lib/alertDevices";
import { deviceWord } from "@/lib/alertRules";
import { allowAppDeviceAction } from "@/lib/actions/alerts";
import { formatPackDateTime } from "@/lib/dateOnly";
import AlertDeviceTable from "@/components/AlertDeviceTable";
import ConfirmSubmitButton from "@/components/ConfirmSubmitButton";

function lastAlert({ lastDeliveredAt, lastFailedAt }: AlertDeviceRow): string {
  const reached = lastDeliveredAt && formatPackDateTime(lastDeliveredAt);
  if (!lastFailedAt || (lastDeliveredAt && lastDeliveredAt > lastFailedAt)) return reached ? `Reached ${reached}` : "None yet";
  return `Couldn't be reached ${formatPackDateTime(lastFailedAt)}${reached ? `; last reached ${reached}` : ""}`;
}

export default async function AlertDevicesPage() {
  await requireAdminSession();
  const [devices, removed] = await Promise.all([listAlertDevices(), listRemovedAppDevices()]);
  const counts = (["iPhone app", "Android app", "Portal", "Website"] as const)
    .map((source) => [source, devices.filter((d) => d.source === source).length] as const)
    .filter(([, count]) => count > 0)
    .map(([source, count]) => `${source} ${count}`);

  return (
    <>
      <div className="section-head">
        <div className="eyebrow">Pack Alerts</div>
        <h2>Devices</h2>
        <p>
          {deviceWord(devices.length)} with alerts on{counts.length > 0 && `: ${counts.join(", ")}`}. Sign-ups need no login,
          so the list can&apos;t show whose device each one is. Someone who turned alerts on in two places is listed twice.
        </p>
      </div>

      <AlertDeviceTable
        devices={devices.map((device) => ({
          id: device.id,
          name: device.name,
          source: device.source,
          signedUp: formatPackDateTime(device.createdAt),
          lastAlert: lastAlert(device),
        }))}
      />
      <p className="form-note" style={{ marginTop: 12 }}>
        Removing a device stops its alerts; its owner isn&apos;t told and can turn them on again. “Reached” means Apple, Google
        or the browser&apos;s alert service took the alert. Devices that uninstall or block alerts drop off by themselves after a
        later alert. “None yet” also covers alerts sent before this list began on December 1, 2026.
      </p>

      {removed.length > 0 && (
        <div className="info-card" style={{ marginTop: 20 }}>
          <h3>Removed App Devices</h3>
          <p>
            The apps sign themselves up again when they&apos;re opened, so removed ones are held here. Each stays off until its
            owner turns alerts off and back on in the app, or you allow it.
          </p>
          <ul className="app-list">
            {removed.map((device) => (
              <li key={device.id}>
                <strong>{device.kind === "ANDROID" ? "Android phone or tablet" : "iPhone or iPad"}</strong>
                <span className="form-note">
                  Removed {formatPackDateTime(device.removedAt)} · signed up {formatPackDateTime(device.signedUpAt)}
                </span>
                <form action={allowAppDeviceAction}>
                  <input type="hidden" name="id" value={device.id} />
                  <ConfirmSubmitButton
                    className="btn btn-quiet btn-small"
                    pendingLabel="Allowing…"
                    message="Let this device get alerts again? It goes back on the list the next time its app is opened."
                  >
                    Allow Again
                  </ConfirmSubmitButton>
                </form>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
