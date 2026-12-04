'use client';

import { useEffect, useState } from 'react';

const api = '/api/admin/notifications';
const secondary = 'min-h-11 rounded-lg border border-[#72572b] px-4 py-2 font-semibold text-[#f5d480] disabled:opacity-50';

async function manageDevice(action: string, data: object) {
  const response = await fetch(api, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...data }),
  });
  return { response, result: await response.json() };
}

function applicationKey(key: string) {
  const padded = key.padEnd(Math.ceil(key.length / 4) * 4, '=');
  return Uint8Array.from(atob(padded.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0));
}

export default function NotificationSettings() {
  const [permission, setPermission] = useState<NotificationPermission | 'unavailable'>();
  const [registration, setRegistration] = useState<ServiceWorkerRegistration>();
  const [device, setDevice] = useState<PushSubscription | null>();
  const [subscribed, setSubscribed] = useState<boolean>();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    function refreshPermission() {
      if ('Notification' in window) setPermission(Notification.permission);
    }
    async function prepare() {
      const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent)
        || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      if (ios && !matchMedia('(display-mode: standalone)').matches &&
          !(navigator as Navigator & { standalone?: boolean }).standalone) {
        setPermission('unavailable');
        setError('Open JIG Admin from the iPhone Home Screen to enable notifications.');
        return;
      }
      if (!isSecureContext || !('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
        setPermission('unavailable');
        setError('This browser or connection does not support Web Push.');
        return;
      }

      refreshPermission();
      const configResponse = await fetch(api, { cache: 'no-store' });
      const config = await configResponse.json();
      if (!configResponse.ok) throw new Error(config.error);
      await navigator.serviceWorker.register('/admin/push-sw.js', { scope: '/admin/' });
      const ready = await navigator.serviceWorker.ready;
      if (new URL(ready.scope).pathname !== '/admin/') {
        throw new Error('The admin notification worker is not active. Reload this page and try again.');
      }
      const current = await ready.pushManager.getSubscription();
      if (cancelled) return;
      setRegistration(ready);
      setDevice(current);
      setKey(config.publicKey || '');
      if (!config.publicKey) setError('Web Push has not been configured on this deployment.');
      if (!current) {
        setSubscribed(false);
        return;
      }
      const { response, result } = await manageDevice('status', { endpoint: current.endpoint });
      if (!cancelled && response.ok) setSubscribed(result.subscribed);
      if (!response.ok) throw new Error(result.error);
    }
    void prepare().catch((err) => {
      if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load this device’s notification settings.');
    });
    window.addEventListener('focus', refreshPermission);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', refreshPermission);
    };
  }, []);

  async function update(action: 'enable' | 'disable' | 'test') {
    if (!registration || busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (action === 'enable') {
        // Calling subscribe directly from the button gesture lets iOS prompt for permission.
        const subscription = device ?? await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: applicationKey(key),
        });
        setDevice(subscription);
        const { response, result } = await manageDevice(action, { subscription: subscription.toJSON() });
        if (!response.ok) throw new Error(result.error);
        setSubscribed(true);
        setMessage('Order notifications are enabled on this device.');
      } else if (device) {
        const { response, result } = await manageDevice(action, { endpoint: device.endpoint });
        if (typeof result.subscribed === 'boolean') setSubscribed(result.subscribed);
        if (response.status === 410) {
          await device.unsubscribe();
          setDevice(null);
        }
        if (!response.ok) throw new Error(result.error);
        if (action === 'disable') {
          await device.unsubscribe();
          setDevice(null);
          setMessage('Order notifications are disabled on this device.');
        } else {
          setMessage('The push service accepted the test. Check this device’s notifications.');
        }
      }
    } catch (err) {
      if (Notification.permission !== 'denied') {
        setError(err instanceof Error && !(err instanceof DOMException) ? err.message : 'The browser could not update notifications. Check your settings and try again.');
      }
    } finally {
      setPermission(Notification.permission);
      setBusy(false);
    }
  }

  return (
    <>
      <dl className="my-5 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl bg-[#1c1c1c] p-4">
          <dt className="text-sm text-zinc-400">Browser permission</dt>
          <dd className="mt-1 font-semibold capitalize">{permission === 'default' ? 'Ask on this device' : permission ?? 'Checking…'}</dd>
        </div>
        <div className="rounded-xl bg-[#1c1c1c] p-4">
          <dt className="text-sm text-zinc-400">Device subscription</dt>
          <dd className="mt-1 font-semibold">{subscribed === undefined ? 'Unconfirmed' : subscribed ? 'Enabled' : 'Disabled'}</dd>
        </div>
      </dl>
      <div className="grid gap-2 sm:flex sm:flex-wrap">
        <button type="button" onClick={() => void update('enable')} disabled={busy || !registration || !key || subscribed === true || permission === 'denied'} className="min-h-11 rounded-lg bg-[#f5d480] px-4 py-2 font-bold text-[#17110a] disabled:opacity-50">
          Enable Notifications
        </button>
        <button type="button" onClick={() => void update('disable')} disabled={busy || !device} className={secondary}>Disable Notifications</button>
        <button type="button" onClick={() => void update('test')} disabled={busy || !subscribed || !key || permission !== 'granted'} className={secondary}>Send Test Notification</button>
      </div>
      {permission === 'denied' && <p role="alert" className="mt-4 text-sm text-rose-300">Notifications are blocked. Allow them in your device or browser settings, then return here.</p>}
      {error && <p role="alert" className="mt-4 text-sm text-rose-300">{error}</p>}
      {message && <p role="status" className="mt-4 text-sm text-emerald-300">{message}</p>}
      <div className="mt-6 border-t border-[#72572b] pt-5 text-sm text-zinc-300">
        <h2 className="font-semibold text-[#f5d480]">Set up on iPhone · iOS 16.4 or later</h2>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>Open the admin dashboard in Safari and choose Share, then Add to Home Screen.</li>
          <li>Launch JIG Admin from its icon, sign in, and open Notifications.</li>
          <li>Tap Enable Notifications, choose Allow, and send a test. Check Settings → Notifications and Focus for lock-screen alerts.</li>
        </ol>
      </div>
    </>
  );
}
