let ctx: AudioContext | null = null;

/** A short beep. Browsers only allow sound after the user has touched the page once (going online counts). */
export function beep() {
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    ctx ??= new Ctor();
    void ctx.resume();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 880;
    gain.gain.value = 0.15;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.25);
  } catch {
    /* sound is a bonus, never an error */
  }
}

export function vibrate(pattern: number[] = [200, 100, 200]) {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* not supported */
  }
}

/** Ask once, from a click; the browser ignores it elsewhere. Notifications need https or localhost. */
export async function askNotificationPermission() {
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') await Notification.requestPermission();
  } catch {
    /* ignore */
  }
}

export async function showNotification(title: string, body?: string) {
  try {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    const options = { body, tag: 'smarttaxi', lang: 'fa', dir: 'rtl', icon: '/icons/icon-192.png', vibrate: [200, 100, 200] } as NotificationOptions;
    // Android Chrome only allows notifications made by a service worker
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
    if (reg) {
      await reg.showNotification(title, options);
      return;
    }
    new Notification(title, options);
  } catch {
    /* ignore */
  }
}

export function alertUser(title: string, body?: string) {
  beep();
  vibrate();
  void showNotification(title, body);
}

/** Ids in `next` that were not in `prev`. */
export const newIds = (prev: string[], next: string[]): string[] => next.filter((id) => !prev.includes(id));
