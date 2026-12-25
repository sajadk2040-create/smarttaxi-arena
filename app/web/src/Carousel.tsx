import { useEffect, useRef, useState, type ReactNode } from 'react';
import { faNumber } from './pricingUi';

/**
 * Cards side by side; drag or swipe to the next one (the browser snaps to a card). `render` is told which card is in view,
 * so a heavy card (a map) can be drawn only for that one. The buttons and the count say how many there are.
 */
export default function Carousel<T>({ items, keyOf, render }: { items: T[]; keyOf: (item: T) => string; render: (item: T, active: boolean) => ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const count = items.length;

  useEffect(() => {
    const root = box.current;
    if (!root) return;
    // the card that fills most of the view is the active one (works in both reading directions)
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setIndex(Number((e.target as HTMLElement).dataset.index));
      },
      { root, threshold: 0.6 },
    );
    Array.from(root.children).forEach((c) => io.observe(c));
    return () => io.disconnect();
  }, [count]);

  const at = Math.min(index, Math.max(0, count - 1));
  const go = (i: number) => (box.current?.children[i] as HTMLElement | undefined)?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });

  return (
    <div className="grid gap-2">
      {count > 1 && (
        <div className="flex items-center justify-between text-sm">
          <button type="button" onClick={() => go(at - 1)} disabled={at === 0} className="rounded-md border border-ink/20 px-3 py-1 disabled:opacity-40">
            سفر قبلی
          </button>
          <span className="text-ink/70">
            سفر {faNumber(at + 1)} از {faNumber(count)} (به کنار بکشید)
          </span>
          <button type="button" onClick={() => go(at + 1)} disabled={at === count - 1} className="rounded-md border border-ink/20 px-3 py-1 disabled:opacity-40">
            سفر بعدی
          </button>
        </div>
      )}
      <div ref={box} className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-2">
        {items.map((item, i) => (
          <div key={keyOf(item)} data-index={i} className="w-full shrink-0 snap-center">
            {render(item, i === at)}
          </div>
        ))}
      </div>
    </div>
  );
}
