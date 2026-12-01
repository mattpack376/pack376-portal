"use client";

import { useEffect, useState } from "react";
import { removeAlertDeviceAction, thisAlertDeviceIdAction } from "@/lib/actions/alerts";
import ConfirmSubmitButton from "@/components/ConfirmSubmitButton";

export type AlertDeviceItem = { id: string; name: string; source: string; signedUp: string; lastAlert: string };

/** The Admin's list of devices with alerts on. Marks the one it's being read on, when that one gets alerts here. */
export default function AlertDeviceTable({ devices }: { devices: AlertDeviceItem[] }) {
  const [thisId, setThisId] = useState<string | null>(null);

  useEffect(() => {
    let left = false;
    async function look() {
      const registration = await navigator.serviceWorker?.getRegistration("/");
      const subscription = await registration?.pushManager?.getSubscription();
      const id = subscription ? await thisAlertDeviceIdAction(subscription.endpoint) : null;
      if (!left) setThisId(id);
    }
    // Only a label: without it the list is still right.
    look().catch(() => undefined);
    return () => {
      left = true;
    };
  }, []);

  return (
    <div className="table-scroll">
      <table className="data-table cards-md">
        <thead>
          <tr>
            <th>Device</th>
            <th>Signed up through</th>
            <th>Signed up</th>
            <th>Last alert</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {devices.length === 0 && (
            <tr>
              <td colSpan={5}>No devices have alerts on yet.</td>
            </tr>
          )}
          {devices.map((device) => (
            <tr key={device.id}>
              <td>
                {device.name} {device.id === thisId && <span className="badge-pill badge-pending">This device</span>}
              </td>
              <td data-label="Through">{device.source}</td>
              <td data-label="Signed up">{device.signedUp}</td>
              <td data-label="Last alert" className="cell-wrap">{device.lastAlert}</td>
              <td className="actions">
                <form action={removeAlertDeviceAction}>
                  <input type="hidden" name="id" value={device.id} />
                  <ConfirmSubmitButton
                    className="btn btn-danger btn-small"
                    pendingLabel="Removing…"
                    message={`Remove this ${device.id === thisId ? "device (the one you're using)" : "device"} from Pack Alerts? ${device.name}, ${device.source}, signed up ${device.signedUp}. It stops getting alerts.`}
                  >
                    Remove
                  </ConfirmSubmitButton>
                </form>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
