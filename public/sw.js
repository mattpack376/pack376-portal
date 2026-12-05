/*
 * Pack 376's service worker. It does one job: show a Pack Alert when one
 * arrives, open the right page when it's tapped, and keep the device signed
 * up when the browser changes its push address. It keeps no copies of
 * pages and answers no page requests, so the site always loads fresh.
 *
 * Newer iPhones and Macs show alerts by themselves from the same message
 * (Declarative Web Push) and don't need this for that.
 */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

/** Where a message with no usable address opens. The portal's address has no /app. */
const HOME = self.location.hostname.startsWith("portal.") ? "/portal/alerts" : "/app";

/** Only the pack's own pages, whatever the message says. */
function pageToOpen(navigate) {
  try {
    const url = new URL(navigate, self.location.origin);
    if (url.origin === self.location.origin) return url.href;
  } catch {
    // Not an address; fall through.
  }
  return new URL(HOME, self.location.origin).href;
}

self.addEventListener("push", (event) => {
  let alert = {};
  try {
    alert = event.data.json().notification || {};
  } catch {
    // Browsers require something to be shown for every push.
  }
  event.waitUntil(
    self.registration.showNotification(alert.title || "Pack 376", {
      body: alert.body || "Open the app for the latest.",
      tag: alert.tag,
      lang: alert.lang,
      icon: "/icon-192.png",
      // Android's status bar draws this in one color from its shape alone.
      badge: "/badge-96.png",
      data: { navigate: pageToOpen(alert.navigate || HOME) },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const href = pageToOpen((event.notification.data && event.notification.data.navigate) || HOME);
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (windows) => {
      // Reuse a window the site already has open (on the portal its addresses
      // differ from the alert's /portal/... link, so any of the site's own
      // windows will do): bring it forward and show the alert's page there.
      const exact = windows.find((client) => client.url === href);
      if (exact) return exact.focus();
      const mine = windows.find((client) => new URL(client.url).origin === self.location.origin && "navigate" in client);
      if (mine) {
        try {
          const focused = await mine.focus();
          return await (focused || mine).navigate(href);
        } catch {
          // A window the worker doesn't control can't be steered; open a new one.
        }
      }
      return self.clients.openWindow(href);
    }),
  );
});

/*
 * The browser replaced this device's push address (Firefox and Chrome do now
 * and then). Sign the new one up in place of the old, or the next alert to the
 * old address fails and the device quietly drops off the list.
 */
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      const old = event.oldSubscription;
      let fresh = event.newSubscription;
      if (!fresh && old && old.options && old.options.applicationServerKey) {
        fresh = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: old.options.applicationServerKey });
      }
      if (!old || !fresh) return; // Nothing to match it to; the alerts page signs it up again next visit.
      const keys = fresh.toJSON().keys || {};
      await fetch("/api/alerts/resubscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "omit",
        body: JSON.stringify({ oldEndpoint: old.endpoint, endpoint: fresh.endpoint, p256dh: keys.p256dh, auth: keys.auth }),
      });
    })().catch(() => {}),
  );
});
