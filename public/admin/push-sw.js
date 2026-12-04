self.addEventListener('push', (event) => {
  let message;
  try {
    message = event.data?.json();
  } catch {
    return;
  }
  if (!message || typeof message.title !== 'string' || typeof message.body !== 'string') return;
  const path = notificationPath(message.path);
  event.waitUntil(self.registration.showNotification(message.title, {
    body: message.body,
    icon: '/favicon-96x96.png',
    data: { path },
    tag: path,
  }));
});

function notificationPath(path) {
  return typeof path === 'string' && /^(?:\/admin\/notifications|\/admin\/orders\/[a-zA-Z0-9_-]{1,128})$/.test(path)
    ? path
    : '/admin/dashboard';
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const path = notificationPath(event.notification.data?.path);
  event.waitUntil((async () => {
    const target = new URL(path, self.location.origin).href;
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find((client) => client.url === target);
    if (existing) await existing.focus();
    else await self.clients.openWindow(target);
  })());
});
