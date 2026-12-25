import { useState } from 'react';
import { isLocalOrigin, shareMessage, trackLink } from './trackUi';

/** The sender passes the recipient's page on by any messenger (or copies it). The recipient needs no app. */
export default function ShareLink({ token }: { token: string }) {
  const [note, setNote] = useState('');
  const origin = window.location.origin;
  const url = trackLink(origin, token);

  async function share() {
    setNote('');
    try {
      if (navigator.share) {
        await navigator.share({ title: 'پیگیری بسته', text: shareMessage(url), url });
        return;
      }
      await navigator.clipboard.writeText(shareMessage(url));
      setNote('پیوند کپی شد؛ آن را برای گیرنده بفرستید.');
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setNote('ارسال یا کپی نشد؛ پیوند را از پایین خودتان کپی کنید.');
    }
  }

  return (
    <div className="grid gap-2">
      <button type="button" onClick={share} className="justify-self-start rounded-md bg-route px-4 py-2 font-semibold text-white">
        ارسال پیوند پیگیری برای گیرنده
      </button>
      <p className="select-all break-all text-xs text-ink/60" dir="ltr">
        {url}
      </p>
      {isLocalOrigin(origin) && <p className="text-xs text-red-700">این نشانی فقط روی همین رایانه یا شبکه باز می‌شود؛ برای اینکه گیرنده بتواند آن را باز کند، برنامه باید روی یک دامنهٔ عمومی باشد.</p>}
      {note && (
        <p role="status" className="text-sm text-route">
          {note}
        </p>
      )}
    </div>
  );
}
