import { getPushKey, removePushSubscription, savePushSubscription } from './api';
import { urlBase64ToUint8Array, type PushState } from './notifyUi';

// Its own worker and scope, so the app's /sw.js is not touched. The scope needs no page: push events reach the worker anyway.
const PUSH_SW_URL = '/push-sw.js';
const PUSH_SW_SCOPE = '/push-scope/';

/** Push needs https (or localhost), a service worker and the Push API. On iPhone it works only in the installed app. */
export const pushSupported = (): boolean =>
  typeof window !== 'undefined' && window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

const existing = () => navigator.serviceWorker.getRegistration(PUSH_SW_SCOPE);

export async function getPushState(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  try {
    const sub = await (await existing())?.pushManager.getSubscription();
    return sub ? 'on' : 'off';
  } catch {
    return 'off';
  }
}

async function activeRegistration(): Promise<ServiceWorkerRegistration> {
  const reg = await navigator.serviceWorker.register(PUSH_SW_URL, { scope: PUSH_SW_SCOPE });
  if (reg.active) return reg;
  const worker = reg.installing ?? reg.waiting;
  if (!worker || worker.state === 'activated') return reg;
  await new Promise<void>((resolve) => {
    worker.addEventListener('statechange', () => {
      if (worker.state === 'activated') resolve();
    });
  });
  return reg;
}

/** Asks permission (call it from a click), subscribes this browser and tells the server. */
export async function enablePush(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'blocked' : 'off';
  try {
    const key = await getPushKey();
    if (!key.data) return 'off';
    const reg = await activeRegistration();
    await (await reg.pushManager.getSubscription())?.unsubscribe(); // one made with another server key is useless
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key.data.publicKey) });
    const saved = await savePushSubscription(sub.toJSON());
    if (!saved.ok) {
      await sub.unsubscribe();
      return 'off';
    }
    return 'on';
  } catch {
    return 'off';
  }
}

export async function disablePush(): Promise<PushState> {
  try {
    const sub = await (await existing())?.pushManager.getSubscription();
    if (sub) {
      await removePushSubscription(sub.endpoint);
      await sub.unsubscribe();
    }
  } catch {
    /* already gone */
  }
  return getPushState();
}
