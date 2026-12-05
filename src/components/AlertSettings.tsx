"use client";

import { useEffect, useState, useTransition } from "react";
import { hasPushDeviceAction, removePushDeviceAction, savePushDeviceAction } from "@/lib/actions/alertDevices";

type Status =
  | "loading"
  | "off"
  | "on"
  /** iPhone/iPad in a browser tab: Apple allows alerts only once it's on the Home Screen. */
  | "needs-home-screen"
  /** Opened from a Home Screen icon too old to get alerts; a new icon fixes it. */
  | "old-icon"
  | "blocked"
  | "unsupported";

const NO_ANSWER = "Couldn't reach the site. Check your connection and try again.";
const CANT_TURN_ON = "This browser couldn't turn on alerts. Check that notifications are allowed, or try another browser.";

/** Opened from a Home Screen icon rather than a browser tab: there is no reload button or address bar. */
function isHomeScreenApp() {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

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

/** Turning Pack Alerts on and off for the device in hand. */
export default function AlertSettings({ publicKey, site = "public" }: { publicKey: string; site?: "public" | "portal" }) {
  // The Home Screen icon's name, and what to tap inside it to get back here.
  const app = site === "portal" ? "Pack 376 Portal" : "Pack 376";
  const [status, setStatus] = useState<Status>("loading");
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, startBusy] = useTransition();
  const [homeScreen, setHomeScreen] = useState(false);

  useEffect(() => {
    setHomeScreen(isHomeScreenApp()); // eslint-disable-line react-hooks/set-state-in-effect -- browser-only fact, unknown during the server render
  }, []);

  useEffect(() => {
    let left = false;
    async function look(): Promise<Status> {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        if (!isAppleMobile()) return "unsupported";
        return isHomeScreenApp() ? "old-icon" : "needs-home-screen";
      }
      if (Notification.permission === "denied") return "blocked";
      const subscription = await currentSubscription(publicKey);
      return subscription && (await hasPushDeviceAction(subscription.endpoint)) ? "on" : "off";
    }
    look()
      .catch((): Status => "off")
      .then((found) => {
        if (!left) setStatus(found);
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
      // Closed without an answer: nothing changed, so say how to try again.
      if (permission !== "granted") return setNote("Alerts are still off. Tap Turn On Alerts again and choose Allow when your device asks.");
      let reg: ServiceWorkerRegistration;
      try {
        reg = await registration();
      } catch {
        // Private browsing or site data turned off: the browser won't let the site set alerts up. Not a connection problem.
        return setError(CANT_TURN_ON);
      }
      const old = await reg.pushManager.getSubscription();
      // Made with a key the pack no longer uses: it could never receive anything.
      if (old && !sameKey(old.options.applicationServerKey, keyBytes(publicKey))) await old.unsubscribe();
      let subscription: PushSubscription;
      try {
        subscription = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
      } catch {
        return setError(CANT_TURN_ON);
      }
      const result = await savePushDeviceAction(details(subscription));
      if (result.error) return setError(result.error);
      setStatus("on");
      setNote("Alerts are on.");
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
      setStatus("off");
      setNote("Alerts are off on this device.");
    });
  }

  return (
    <div className="info-card" aria-busy={busy || status === "loading"}>
      <h2>{status === "on" ? "🔔 Alerts are on" : "Turn on alerts"}</h2>
      {error && <div className="form-error" role="alert">{error}</div>}
      {note && !error && <div className="form-success" role="status">{note}</div>}

      {status === "loading" && <p>Checking this device…</p>}

      {status === "needs-home-screen" && (
        <>
          <p>On an iPhone or iPad, add {app} to your Home Screen first. It takes about 20 seconds:</p>
          <ol style={{ margin: 0, paddingLeft: 20 }}>
            <li>Open this page in <strong>Safari</strong> (not inside Facebook, Instagram or Gmail).</li>
            <li>Tap <strong>Share</strong> (the square with the arrow). If you don&apos;t see it, first tap <strong>•••</strong> or the <strong>lines</strong> beside the web address.</li>
            <li>Tap <strong>Add to Home Screen</strong> (it may be under <strong>View More</strong>), then <strong>Add</strong>.</li>
            <li>Open <strong>{app}</strong> from your Home Screen, {site === "portal" ? "sign in, open the menu and tap " : "tap "}<strong>{site === "portal" ? "Get Alerts" : "Pack Alerts"}</strong>, and turn alerts on.</li>
          </ol>
          <p className="form-note">Needs iOS 16.4 or newer. If you already added it and still see this, update your iPhone.</p>
        </>
      )}

      {status === "old-icon" && (
        <p>
          This Home Screen icon can&apos;t get alerts. Delete it, open this page in <strong>Safari</strong>, and add it again
          (<strong>Share</strong>, then <strong>Add to Home Screen</strong>). Needs iOS 16.4 or newer.
        </p>
      )}

      {status === "unsupported" && (
        <p>This browser can&apos;t receive alerts. Try Chrome, Edge, Firefox or Safari, and open the page directly rather than inside another app.</p>
      )}

      {status === "blocked" &&
        (homeScreen ? (
          <p>
            Notifications for {app} are blocked on this device. Turn them on in <strong>Settings</strong> ›{" "}
            <strong>Notifications</strong> › <strong>{app}</strong>, then close {app} and open it again.
          </p>
        ) : (
          <p>
            Notifications for {app} are blocked on this device. Allow them in your phone&apos;s or browser&apos;s notification
            settings, then reload this page.
          </p>
        ))}

      {(status === "off" || status === "on") && (
        <fieldset disabled={busy} className="alert-fields">
          <p>{status === "on" ? "This device gets pack alerts." : "Everyone gets the same pack alerts."}</p>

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
