"use client";

import { useEffect, useState, useTransition } from "react";
import { getPushDeviceAction, removePushDeviceAction, savePushDeviceAction } from "@/lib/actions/alertDevices";
import type { DeviceChoices } from "@/lib/alertDeviceWrite";

type Status =
  | "loading"
  | "off"
  | "on"
  /** iPhone/iPad in a browser tab: Apple allows alerts only once it's on the Home Screen. */
  | "needs-home-screen"
  | "blocked"
  | "unsupported";

const NO_ANSWER = "Couldn't reach the site. Check your connection and try again.";

function isAppleMobile() {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64url.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4)), (c) => c.charCodeAt(0));
}

function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array) {
  if (!a) return false;
  const bytes = new Uint8Array(a);
  return bytes.length === b.length && bytes.every((v, i) => v === b[i]);
}

async function registration() {
  await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
  return navigator.serviceWorker.ready;
}

/** This device's working sign-up, if it has one made with the pack's current key. */
async function currentSubscription(publicKey: string) {
  const reg = await navigator.serviceWorker.getRegistration("/");
  const subscription = (await reg?.pushManager.getSubscription()) ?? null;
  return subscription && sameKey(subscription.options.applicationServerKey, keyBytes(publicKey)) ? subscription : null;
}

function details(subscription: PushSubscription) {
  const { endpoint, keys } = subscription.toJSON();
  return { endpoint: endpoint ?? "", p256dh: keys?.p256dh ?? "", auth: keys?.auth ?? "" };
}

/** Turning Pack Alerts on and off for the device in hand, and choosing its dens. */
export default function AlertSettings({
  publicKey,
  dens,
  canGetLeaderAlerts,
}: {
  publicKey: string;
  dens: { id: string; name: string }[];
  /** A leader is signed in on this device. */
  canGetLeaderAlerts: boolean;
}) {
  const [status, setStatus] = useState<Status>("loading");
  const [choices, setChoices] = useState<DeviceChoices>({ denIds: [], leaderAlerts: false });
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, startBusy] = useTransition();

  useEffect(() => {
    let left = false;
    async function look(): Promise<[Status, DeviceChoices | null]> {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        return [isAppleMobile() ? "needs-home-screen" : "unsupported", null];
      }
      if (Notification.permission === "denied") return ["blocked", null];
      const subscription = await currentSubscription(publicKey);
      const saved = subscription ? await getPushDeviceAction(subscription.endpoint) : null;
      return saved ? ["on", saved] : ["off", null];
    }
    look()
      .catch((): [Status, null] => ["off", null])
      .then(([found, saved]) => {
        if (left) return;
        if (saved) setChoices(saved);
        setStatus(found);
      });
    return () => {
      left = true;
    };
  }, [publicKey]);

  function run(work: () => Promise<void>) {
    setError(null);
    setNote(null);
    startBusy(async () => {
      try {
        await work();
      } catch {
        setError(NO_ANSWER);
      }
    });
  }

  function turnOn() {
    // Asked first, straight from the tap: browsers only show the question then.
    const asked = Notification.requestPermission();
    run(async () => {
      const permission = await asked;
      if (permission === "denied") return setStatus("blocked");
      if (permission !== "granted") return;
      const reg = await registration();
      const old = await reg.pushManager.getSubscription();
      // Made with a key the pack no longer uses: it could never receive anything.
      if (old && !sameKey(old.options.applicationServerKey, keyBytes(publicKey))) await old.unsubscribe();
      let subscription: PushSubscription;
      try {
        subscription = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
      } catch {
        return setError("This browser couldn't turn on alerts. Check that notifications are allowed, or try another browser.");
      }
      const result = await savePushDeviceAction({ ...details(subscription), denIds: choices.denIds });
      if ("error" in result) return setError(result.error);
      setChoices(result.choices);
      setStatus("on");
      setNote("Alerts are on.");
    });
  }

  function save(next: Partial<DeviceChoices>) {
    const before = choices;
    setChoices({ ...choices, ...next });
    run(async () => {
      let failure: string | null = NO_ANSWER;
      try {
        const subscription = await currentSubscription(publicKey);
        if (!subscription) {
          setChoices(before);
          return setStatus("off");
        }
        const result = await savePushDeviceAction({
          ...details(subscription),
          denIds: next.denIds ?? before.denIds,
          leaderAlerts: next.leaderAlerts,
        });
        if ("error" in result) failure = result.error;
        else {
          failure = null;
          setChoices(result.choices);
          setNote("Saved ✓");
        }
      } finally {
        if (failure) {
          setChoices(before);
          setError(failure);
        }
      }
    });
  }

  function turnOff() {
    run(async () => {
      const subscription = await currentSubscription(publicKey);
      if (subscription) {
        // The server first: if that fails, alerts are still on and the button still works.
        await removePushDeviceAction(subscription.endpoint);
        await subscription.unsubscribe();
      }
      setChoices({ denIds: [], leaderAlerts: false });
      setStatus("off");
      setNote("Alerts are off on this device.");
    });
  }

  const chosenDens = choices.denIds.filter((id) => dens.some((den) => den.id === id));

  return (
    <div className="info-card" aria-busy={busy || status === "loading"}>
      <h2>{status === "on" ? "🔔 Alerts are on" : "Turn on alerts"}</h2>
      {error && <div className="form-error" role="alert">{error}</div>}
      {note && !error && <div className="form-success" role="status">{note}</div>}

      {status === "loading" && <p>Checking this device…</p>}

      {status === "needs-home-screen" && (
        <>
          <p>On an iPhone or iPad, add Pack 376 to your Home Screen first. It takes about 20 seconds:</p>
          <ol style={{ margin: 0, paddingLeft: 20 }}>
            <li>Open this page in <strong>Safari</strong> (not inside Facebook, Instagram or Gmail).</li>
            <li>Tap <strong>Share</strong> (the square with the arrow). If you don&apos;t see it, tap <strong>•••</strong> first.</li>
            <li>Tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>
            <li>Open <strong>Pack 376</strong> from your Home Screen, tap <strong>Pack Alerts</strong>, and turn alerts on.</li>
          </ol>
          <p className="form-note">Needs iOS 16.4 or newer. If you already added it and still see this, update your iPhone.</p>
        </>
      )}

      {status === "unsupported" && (
        <p>This browser can&apos;t receive alerts. Try Chrome, Edge, Firefox or Safari, and open the page directly rather than inside another app.</p>
      )}

      {status === "blocked" && (
        <p>
          Notifications for Pack 376 are blocked on this device. Allow them in your phone&apos;s or browser&apos;s notification
          settings, then reload this page.
        </p>
      )}

      {(status === "off" || status === "on") && (
        <fieldset disabled={busy} className="alert-fields">
          <legend className="alert-legend">
            Everyone gets pack-wide alerts. Pick your den{dens.length > 1 ? "(s)" : ""} for den news too:
          </legend>
          {dens.length === 0 && <p className="form-note">This season&apos;s dens aren&apos;t set up yet.</p>}
          <div className="alert-choices">
            {dens.map((den) => (
              <label key={den.id} className="alert-choice">
                <input
                  type="checkbox"
                  checked={choices.denIds.includes(den.id)}
                  onChange={(e) => {
                    const denIds = e.target.checked ? [...chosenDens, den.id] : chosenDens.filter((id) => id !== den.id);
                    if (status === "on") save({ denIds });
                    else setChoices({ ...choices, denIds });
                  }}
                />
                {den.name}
              </label>
            ))}
          </div>
          {status === "on" && dens.length > 0 && chosenDens.length === 0 && (
            <p className="form-note">No den chosen for this season, so you&apos;ll get pack-wide alerts only.</p>
          )}

          {status === "on" && (canGetLeaderAlerts || choices.leaderAlerts) && (
            <>
              <p className="alert-legend">For leaders:</p>
              <label className="alert-choice">
                <input
                  type="checkbox"
                  checked={choices.leaderAlerts}
                  onChange={(e) => save({ leaderAlerts: e.target.checked })}
                />
                Leader alerts
              </label>
              <p className="form-note">These stop if you log out here, or if your password or access level changes.</p>
            </>
          )}

          <div style={{ marginTop: 16 }}>
            {status === "off" ? (
              <button type="button" className="btn btn-primary" onClick={turnOn}>
                {busy ? "Turning on…" : "Turn On Alerts"}
              </button>
            ) : (
              <button type="button" className="btn btn-quiet" onClick={turnOff}>
                {busy ? "Saving…" : "Turn Off Alerts"}
              </button>
            )}
          </div>
        </fieldset>
      )}
    </div>
  );
}
