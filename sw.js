// Shows notifications on iPhone and in browsers, even when the app is closed.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => {
  let m = {};
  try { m = e.data.json(); } catch {}
  // iPhones insist that every push shows something, so there is always a fallback
  e.waitUntil(self.registration.showNotification(m.title || "Card Dex", { body: m.body || "There's something new in your groups", icon: "icon.png", tag: m.tag || m.gid || "dex", renotify: true, data: { gid: m.gid || "", url: m.url || "" } }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const gid = e.notification.data?.gid || "";
  const url = e.notification.data?.url || "";
  if (url.startsWith("https://")) return e.waitUntil(self.clients.openWindow(url));
  e.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (open[0]) { open[0].postMessage({ gid }); return open[0].focus(); }
    return self.clients.openWindow("./" + (gid ? "#group=" + gid : ""));
  })());
});
