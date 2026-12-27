/* Shows Pulse alerts as notifications, even when Pulse is closed. */
self.addEventListener("install", function () { self.skipWaiting(); });
self.addEventListener("activate", function (e) { e.waitUntil(self.clients.claim()); });

self.addEventListener("push", function (event) {
  var m = {};
  try { m = event.data.json(); } catch (_) {}
  event.waitUntil(
    self.registration.showNotification(String(m.title || "Pulse"), {
      body: String(m.body || "Something needs your attention."),
      icon: "/icon-192.png",
      data: { link: String(m.link || "/dashboard/alerts") },
    })
  );
});

self.addEventListener("notificationclick", function (event) {
  event.notification.close();
  // Only ever opens Pulse itself
  var url = new URL("/dashboard/alerts", self.location.origin);
  try {
    var asked = new URL(event.notification.data.link, self.location.origin);
    if (asked.origin === self.location.origin) url = asked;
  } catch (_) {}
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (open) {
      for (var i = 0; i < open.length; i++) {
        if (open[i].url === url.href && "focus" in open[i]) return open[i].focus();
      }
      return self.clients.openWindow(url.href);
    })
  );
});
