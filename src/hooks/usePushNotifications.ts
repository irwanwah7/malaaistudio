import { apiFetch } from '../services/firebaseClient';

export interface PushStatusInfo {
  supported: boolean;
  permission: NotificationPermission | 'unsupported';
  isSubscribed: boolean;
  isIOS: boolean;
  isStandalone: boolean;
}

export function isPushNotificationSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function detectIOSStandalone(): { isIOS: boolean; isStandalone: boolean } {
  if (typeof window === 'undefined') return { isIOS: false, isStandalone: false };
  const ua = navigator.userAgent || '';
  const isIOS = /iPad|iPhone|iPod/.test(ua);
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return { isIOS, isStandalone };
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function uint8ArrayToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function waitForServiceWorkerReady(timeoutMs = 6000): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  const timeoutPromise = new Promise<null>((resolve) => {
    setTimeout(() => resolve(null), timeoutMs);
  });
  try {
    return await Promise.race([navigator.serviceWorker.ready, timeoutPromise]);
  } catch {
    return null;
  }
}

export async function getCurrentPushState(): Promise<PushStatusInfo> {
  const { isIOS, isStandalone } = detectIOSStandalone();
  if (!isPushNotificationSupported()) {
    return {
      supported: false,
      permission: 'unsupported',
      isSubscribed: false,
      isIOS,
      isStandalone,
    };
  }

  const permission = Notification.permission;
  const reg = await waitForServiceWorkerReady(3000);
  if (!reg) {
    return {
      supported: true,
      permission,
      isSubscribed: false,
      isIOS,
      isStandalone,
    };
  }

  const sub = await reg.pushManager.getSubscription();
  return {
    supported: true,
    permission,
    isSubscribed: Boolean(sub && permission === 'granted'),
    isIOS,
    isStandalone,
  };
}

export async function syncOrSubscribePush(autoSubscribeIfGranted: boolean): Promise<boolean> {
  if (!isPushNotificationSupported()) return false;
  if (Notification.permission !== 'granted') return false;

  const reg = await waitForServiceWorkerReady(6000);
  if (!reg) return false;

  const statusResp = await apiFetch<{ publicKey: string }>('/api/push/status');
  const publicKey = statusResp.publicKey;
  if (!publicKey) return false;

  let sub = await reg.pushManager.getSubscription();

  // Re-subscribe if VAPID public key rotated on server
  if (sub && sub.options?.applicationServerKey) {
    const currentKey = uint8ArrayToBase64Url(new Uint8Array(sub.options.applicationServerKey));
    if (currentKey !== publicKey) {
      await sub.unsubscribe().catch(() => false);
      sub = null;
    }
  }

  if (!sub && autoSubscribeIfGranted) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    });
  }

  if (!sub) return false;

  const json = sub.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
    return false;
  }

  await apiFetch('/api/push/subscribe', {
    method: 'POST',
    body: JSON.stringify({
      endpoint: json.endpoint,
      keys: {
        p256dh: json.keys.p256dh,
        auth: json.keys.auth,
      },
    }),
  });

  return true;
}

export async function enableBrowserPush(): Promise<{
  ok: boolean;
  reason?: 'unsupported' | 'denied' | 'sw_unavailable';
}> {
  if (!isPushNotificationSupported()) {
    return { ok: false, reason: 'unsupported' };
  }

  const permission =
    Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();

  if (permission !== 'granted') {
    return { ok: false, reason: 'denied' };
  }

  const reg = await waitForServiceWorkerReady(6000);
  if (!reg) {
    return { ok: false, reason: 'sw_unavailable' };
  }

  const subscribed = await syncOrSubscribePush(true);
  return subscribed ? { ok: true } : { ok: false, reason: 'sw_unavailable' };
}

export async function disableBrowserPush(): Promise<void> {
  if (!isPushNotificationSupported()) return;
  const reg = await waitForServiceWorkerReady(3000);
  const sub = reg ? await reg.pushManager.getSubscription() : null;
  const endpoint = sub?.endpoint || '';

  await apiFetch('/api/push/unsubscribe', {
    method: 'DELETE',
    body: JSON.stringify(endpoint ? { endpoint } : {}),
  });

  if (sub) {
    await sub.unsubscribe().catch(() => false);
  }
}

export async function sendTestBrowserPush(): Promise<void> {
  await apiFetch('/api/push/test', { method: 'POST' });
}
