import { useEffect, useRef, useState } from 'react';
import { themeColor } from './mapStyle';
import { HOLD_MS, holdProgress, holdSecondsLeft, timeTone } from './offerUi';
import { faNumber } from './pricingUi';

/**
 * The big accept button of an offer. It is also the clock: its coloured bar shrinks as the offer's time runs out and turns
 * from the app's teal to amber to red. Accepting needs a deliberate hold of three seconds (a darker fill shows the hold), so a stray tap
 * cannot take a trip; letting go early starts over. Works with a finger, a mouse and the Enter or Space key.
 */
export default function HoldButton({
  fraction,
  label,
  onConfirm,
  disabled = false,
  holdMs = HOLD_MS,
}: {
  fraction: number;
  label: string;
  onConfirm: () => void;
  disabled?: boolean;
  holdMs?: number;
}) {
  const [progress, setProgress] = useState(0);
  const start = useRef<number | null>(null);
  const frame = useRef(0);
  const fired = useRef(false);
  const confirm = useRef(onConfirm);
  confirm.current = onConfirm;

  const stop = () => {
    start.current = null;
    cancelAnimationFrame(frame.current);
    setProgress(0);
  };
  const tick = () => {
    if (start.current === null) return;
    const p = holdProgress(start.current, Date.now(), holdMs);
    setProgress(p);
    if (p >= 1) {
      start.current = null;
      if (!fired.current) {
        fired.current = true;
        navigator.vibrate?.(60);
        confirm.current();
      }
      window.setTimeout(() => {
        fired.current = false;
        setProgress(0);
      }, 900); // if accepting failed the button is ready again
      return;
    }
    frame.current = requestAnimationFrame(tick);
  };
  const begin = () => {
    if (disabled || start.current !== null || fired.current) return;
    start.current = Date.now();
    frame.current = requestAnimationFrame(tick);
  };

  useEffect(() => {
    if (disabled) stop();
  }, [disabled]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const tone = timeTone(fraction);
  const color = tone === 'ok' ? themeColor('--color-route', '#0e7c72') : tone === 'warn' ? themeColor('--color-signal', '#f2a516') : '#dc2626';
  const holding = progress > 0 && progress < 1;

  return (
    <button
      type="button"
      disabled={disabled}
      onPointerDown={begin}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
          e.preventDefault();
          begin();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === 'Enter' || e.key === ' ') stop();
      }}
      onContextMenu={(e) => e.preventDefault()}
      aria-label={`${label} (برای پذیرش ${faNumber(holdMs / 1000)} ثانیه نگه دارید)`}
      className="relative h-20 w-full touch-none select-none overflow-hidden rounded-xl border border-ink/20 bg-ink/15 disabled:opacity-50"
    >
      <span className="absolute inset-y-0 start-0" style={{ width: `${Math.round(fraction * 100)}%`, background: color, transition: 'width 1s linear, background-color .6s' }} />
      <span className="absolute inset-y-0 start-0 bg-black/30" style={{ width: `${progress * 100}%` }} />
      <span className="relative z-10 inline-flex flex-col items-center rounded-full bg-white/95 px-5 py-1 text-ink shadow">
        <span className="text-xl font-extrabold">{holding ? `نگه دارید… ${faNumber(holdSecondsLeft(progress, holdMs))}` : label}</span>
        {!holding && <span className="text-xs text-ink/60">{faNumber(holdMs / 1000)} ثانیه نگه دارید</span>}
      </span>
    </button>
  );
}
