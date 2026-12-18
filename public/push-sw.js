/* eslint-disable no-restricted-globals */
self.addEventListener('push', (event) => {
  if (!event.data) return;

  let payload = {};
  try {
    payload = event.data.json();
  } catch {
    payload = {
      title: 'Malahotspot',
      body: event.data.text(),
    };
  }

  const title =
    typeof payload.title === 'string' && payload.title ? payload.title : 'Malahotspot';
  const body =
    typeof payload.body === 'string' && payload.body
      ? payload.body
      : 'Ada pembaruan operasional baru.';
  const targetPage =
    typeof payload.targetPage === 'string' && payload.targetPage
      ? payload.targetPage
      : 'dashboard';
  const senderId =
    typeof payload.senderId === 'string' && payload.senderId ? payload.senderId : null;
  const tag =
    typeof payload.tag === 'string' && payload.tag
      ? payload.tag
      : `malahotspot-${targetPage}`;
  const url =
    typeof payload.url === 'string' && payload.url.startsWith('/')
      ? payload.url
      : `/?page=${encodeURIComponent(targetPage)}${
          senderId ? `&sender=${encodeURIComponent(senderId)}` : ''
        }`;

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag,
      renotify: true,
      data: {
        url,
        targetPage,
        senderId,
      },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const targetUrl =
    typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/';
  const targetPage =
    typeof data.targetPage === 'string' && data.targetPage ? data.targetPage : 'dashboard';
  const senderId = typeof data.senderId === 'string' && data.senderId ? data.senderId : null;

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if ('focus' in client) {
            client.postMessage({
              type: 'MALAHOTSPOT_OPEN_NOTIFICATION',
              targetPage,
              senderId,
            });
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});
