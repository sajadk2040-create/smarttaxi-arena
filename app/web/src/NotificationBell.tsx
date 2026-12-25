import { useEffect, useRef, useState } from 'react';
import { listNotifications, markAllNotificationsRead, markNotificationRead, testPush, type AppNotification } from './api';
import { formatJalaliDateTime } from './jalali';
import { beep, newIds, vibrate } from './notify';
import { badgeText, pushStateText, pushTestText, type PushState } from './notifyUi';
import { usePolling } from './usePolling';
import { disablePush, enablePush, getPushState } from './webPush';

/** The inbox bell: polls every 10 seconds, beeps when something new arrives (not on the first load). */
export default function NotificationBell({ onOpenKind }: { onOpenKind?: (kind: string) => boolean }) {
  const [items, setItems] = useState<AppNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const seen = useRef<string[] | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // the panel closes when something else is pressed, or with Escape
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const [push, setPush] = useState<PushState>('unsupported');
  const [pushBusy, setPushBusy] = useState(false);
  useEffect(() => {
    void getPushState().then(setPush);
  }, []);
  const [pushNote, setPushNote] = useState('');
  async function sendTest() {
    setPushBusy(true);
    setPushNote('');
    try {
      const r = await testPush();
      setPushNote(pushTestText(r.data ?? null));
    } finally {
      setPushBusy(false);
    }
  }
  async function togglePush() {
    setPushBusy(true);
    try {
      setPush(push === 'on' ? await disablePush() : await enablePush());
    } finally {
      setPushBusy(false);
    }
  }

  const load = async () => {
    const res = await listNotifications();
    if (!res.data) return;
    const ids = res.data.items.filter((n) => !n.readAt).map((n) => n.id);
    if (seen.current !== null && newIds(seen.current, ids).length > 0) {
      beep();
      vibrate();
    }
    seen.current = ids;
    setItems(res.data.items);
    setUnread(res.data.unread);
  };
  usePolling(load, 10000);

  async function read(n: AppNotification) {
    if (!n.readAt) {
      await markNotificationRead(n.id);
      await load();
    }
    if (onOpenKind?.(n.kind)) setOpen(false); // go to the screen it is about
  }
  async function readAll() {
    await markAllNotificationsRead();
    await load();
  }

  const badge = badgeText(unread);
  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={badge ? `اعلان‌ها، ${badge} خوانده‌نشده` : 'اعلان‌ها'}
        aria-expanded={open}
        className="relative rounded-md px-2 py-1 text-xl hover:bg-ink/5"
      >
        🔔
        {badge && <span className="absolute -end-1 -top-1 min-w-5 rounded-full bg-red-600 px-1 text-center text-xs font-bold text-white">{badge}</span>}
      </button>
      {open && (
        <div className="absolute end-0 z-20 mt-2 w-80 max-w-[90vw] rounded-lg border border-ink/10 bg-white p-2 shadow-lg">
          <div className="mb-1 flex items-center justify-between px-1">
            <span className="font-semibold">اعلان‌ها</span>
            {unread > 0 && (
              <button type="button" onClick={readAll} className="text-sm text-route underline">
                همه را خواندم
              </button>
            )}
          </div>
          {items.length === 0 ? (
            <p className="p-3 text-center text-sm text-ink/60">اعلانی نیست</p>
          ) : (
            <ul className="max-h-96 divide-y divide-ink/10 overflow-y-auto">
              {items.map((n) => (
                <li key={n.id}>
                  <button type="button" onClick={() => read(n)} className={`block w-full px-2 py-2 text-start ${n.readAt ? 'text-ink/60' : 'font-semibold'}`}>
                    <span className="block">{n.title}</span>
                    {n.body && <span className="block text-sm font-normal">{n.body}</span>}
                    <span className="block text-xs font-normal text-ink/50">{formatJalaliDateTime(n.createdAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {pushStateText(push) && (
            <div className="mt-1 border-t border-ink/10 px-1 pt-2 text-sm">
              <button type="button" onClick={togglePush} disabled={push === 'blocked' || pushBusy} className="text-start text-route underline disabled:text-ink/50 disabled:no-underline">
                {pushStateText(push)}
              </button>
              {push === 'on' && (
                <button type="button" onClick={sendTest} disabled={pushBusy} className="mt-1 block text-start text-route underline disabled:text-ink/50 disabled:no-underline">
                  ارسال اعلان آزمایشی
                </button>
              )}
              {pushNote && <p className="mt-1 text-ink/70">{pushNote}</p>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
