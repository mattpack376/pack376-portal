/*
 * Pack 376's service worker. It does one job: show a Pack Alert when one
 * arrives, and open the right page when it's tapped. It keeps no copies of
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
      data: { navigate: pageToOpen(alert.navigate || HOME) },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const href = pageToOpen((event.notification.data && event.notification.data.navigate) || HOME);
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const open = windows.find((client) => client.url === href);
      return open ? open.focus() : self.clients.openWindow(href);
    }),
  );
});
