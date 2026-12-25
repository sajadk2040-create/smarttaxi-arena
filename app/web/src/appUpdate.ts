import { useEffect, useRef, useState } from 'react';

/** The path of the app's main script in a copy of index.html, e.g. "/assets/index-Dz07QR-f.js"; null if there is none. */
export function scriptPathOf(html: string): string | null {
  const m = /\/assets\/index-[\w-]+\.js/.exec(html);
  return m ? m[0] : null;
}

/** True when the server's page runs a different main script than the one this page runs. Unknown on either side: no update. */
export function isNewVersion(running: string | null, latest: string | null): boolean {
  return running !== null && latest !== null && running !== latest;
}

const runningScript = (): string | null => {
  const src = document.querySelector('script[type="module"][src*="/assets/index-"]')?.getAttribute('src') ?? null;
  return src ? scriptPathOf(src) : null;
};

/**
 * A page that stays open all day (a driver's, with the screen kept on) never fetches the new version by itself.
 * This looks at the server's index.html every 5 minutes and whenever the page comes back to the front,
 * and says when its main script is no longer the one running. Not active in development.
 */
export function useAppUpdate(everyMs = 5 * 60_000): boolean {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    if (!import.meta.env.PROD) return;
    const running = runningScript();
    if (!running) return;
    let alive = true;
    const check = async () => {
      try {
        const res = await fetch(`/index.html?check=${Date.now()}`, { cache: 'no-store' });
        if (res.ok && alive && isNewVersion(running, scriptPathOf(await res.text()))) setAvailable(true);
      } catch {
        /* offline: try again later */
      }
    };
    const timer = setInterval(check, everyMs);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void check();
    };
    document.addEventListener('visibilitychange', onVisible);
    void check();
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [everyMs]);
  return available;
}

/** Drops the service worker's saved copy of the page (it would be served on a slow network) and loads the new version. */
export async function applyUpdate(): Promise<void> {
  try {
    for (const name of await caches.keys()) {
      if (name.startsWith('smarttaxi-shell-')) await (await caches.open(name)).delete('/');
    }
  } catch {
    /* no cache API: a plain reload is enough */
  }
  window.location.reload();
}

/** The page loads the new version by itself when one is waiting, nobody has touched it for a while, and nothing is being typed. */
export function shouldAutoApply(update: boolean, lastActivityMs: number, nowMs: number, idleMs: number, editing: boolean): boolean {
  return update && !editing && nowMs - lastActivityMs >= idleMs;
}

export function useAutoApply(update: boolean, idleMs = 3 * 60_000): void {
  const last = useRef(Date.now());
  useEffect(() => {
    const mark = () => {
      last.current = Date.now();
    };
    const events = ['pointerdown', 'keydown', 'touchstart', 'scroll'];
    for (const e of events) window.addEventListener(e, mark, { passive: true, capture: true });
    const timer = setInterval(() => {
      const a = document.activeElement;
      const editing = a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement || a instanceof HTMLSelectElement;
      if (shouldAutoApply(update, last.current, Date.now(), idleMs, editing)) void applyUpdate();
    }, 15_000);
    return () => {
      for (const e of events) window.removeEventListener(e, mark, { capture: true });
      clearInterval(timer);
    };
  }, [update, idleMs]);
}
