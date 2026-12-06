// The service worker: shows browser notices and opens their page on a tap.
// The notice is encrypted for this browser and already in the user's
// language; it holds a title, a body and a path in this app, never a code,
// a mail body or a subject.
// See docs/04_design/02_internal/04_screen_detail.md「4. ブラウザの通知の受け取り」

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

/**
 * A path in this app only, so a notice cannot open another site. The path
 * is read as a URL and kept only when it stays on this origin ("//x" and
 * "/\x" would leave it).
 */
function safePath(path) {
  if (typeof path !== "string" || !path.startsWith("/")) return "/";
  const url = new URL(path, self.location.origin);
  return url.origin === self.location.origin
    ? url.pathname + url.search + url.hash
    : "/";
}

self.addEventListener("push", (event) => {
  let notice = {};
  try {
    notice = event.data ? event.data.json() : {};
  } catch {
    notice = {};
  }
  const title = typeof notice.title === "string" ? notice.title : "1LetterBox";
  const body = typeof notice.body === "string" ? notice.body : "";
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      data: { path: safePath(notice.path) },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(
    safePath(event.notification.data?.path),
    self.location.origin,
  ).href;
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((windows) => {
        for (const client of windows) {
          if (new URL(client.url).origin === self.location.origin) {
            return client.focus().then((focused) => focused.navigate(url));
          }
        }
        return self.clients.openWindow(url);
      }),
  );
});
