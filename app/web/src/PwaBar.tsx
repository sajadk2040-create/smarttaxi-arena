import { useState } from 'react';
import { applyUpdate, useAppUpdate, useAutoApply } from './appUpdate';
import { isIosUserAgent, isStandalone } from './pwa';
import { useInstallPrompt, useOnline } from './usePwa';

const KEY = 'smarttaxi.installHint.dismissed';

function dismissed(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

/** Offline notice, and the "install the app" offer. */
export default function PwaBar() {
  const online = useOnline();
  const update = useAppUpdate();
  useAutoApply(update);
  const { canInstall, install } = useInstallPrompt();
  const [hidden, setHidden] = useState(dismissed);
  const standalone = isStandalone();
  const ios = isIosUserAgent(navigator.userAgent);

  function hide() {
    setHidden(true);
    try {
      localStorage.setItem(KEY, '1');
    } catch {
      /* ignore */
    }
  }

  const showInstall = !standalone && !hidden && canInstall;
  const showIos = !standalone && !hidden && ios && !canInstall;

  return (
    <div className="grid gap-2 empty:hidden">
      {update && (
        <div role="status" className="flex items-center justify-between gap-3 rounded-lg border border-signal bg-signal/20 p-3 text-sm">
          <span>نسخهٔ جدید برنامه آماده است؛ اگر چند دقیقه به صفحه دست نزنید، خودش به‌روز می‌شود.</span>
          <button type="button" onClick={() => void applyUpdate()} className="shrink-0 rounded-md bg-route px-3 py-1.5 font-semibold text-white">
            به‌روزرسانی
          </button>
        </div>
      )}
      {!online && (
        <p role="status" className="rounded-md bg-red-50 p-3 text-sm text-red-800">
          اتصال اینترنت قطع است. تا برگشت اتصال، اطلاعات به‌روز نمی‌شود.
        </p>
      )}
      {showInstall && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-route/30 bg-route/5 p-3 text-sm">
          <span>برنامه را روی گوشی نصب کنید تا سریع‌تر باز شود و صفحه برای اعلان‌ها روشن بماند.</span>
          <span className="flex shrink-0 gap-2">
            <button type="button" onClick={() => void install()} className="rounded-md bg-route px-3 py-1.5 font-semibold text-white">
              نصب
            </button>
            <button type="button" onClick={hide} className="px-2 text-ink/60">
              بعداً
            </button>
          </span>
        </div>
      )}
      {showIos && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-route/30 bg-route/5 p-3 text-sm">
          <span>برای نصب: در Safari دکمهٔ اشتراک‌گذاری را بزنید و «افزودن به صفحهٔ اصلی» را انتخاب کنید.</span>
          <button type="button" onClick={hide} className="shrink-0 px-2 text-ink/60">
            بستن
          </button>
        </div>
      )}
    </div>
  );
}
