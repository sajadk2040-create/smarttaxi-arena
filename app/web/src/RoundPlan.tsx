import type { PlanStop } from './api';
import { faNumber } from './pricingUi';
import { stopEtaText } from './etaUi';
import { stopLabel } from './tripUi';

/** The driver's round, when carrying several parcels: the stops in the order to go; what is done is ticked and the next is marked. */
export default function RoundPlan({ stops }: { stops: PlanStop[] }) {
  if (stops.length <= 2) return null; // one trip has nothing to order
  return (
    <section className="grid gap-2 rounded-lg border border-ink/10 bg-white p-4" aria-label="برنامهٔ مسیر">
      <h2 className="font-semibold">برنامهٔ مسیر ({faNumber(stops.length / 2)} بسته)</h2>
      <ol className="grid gap-1 text-sm">
        {stops.map((s, i) => (
          <li
            key={`${s.kind}-${s.tripId}`}
            className={`flex items-start gap-2 rounded-md px-2 py-1.5 ${s.next ? 'bg-route/10 font-bold text-route' : s.done ? 'text-ink/40 line-through' : ''}`}
            aria-current={s.next ? 'step' : undefined}
          >
            <span className="w-6 shrink-0 text-center">{s.done ? '✓' : s.next ? '●' : faNumber(i + 1)}</span>
            <span>
              {stopLabel(s)}
              {!s.done && stopEtaText(s.etaMinutes) && <span className="ms-2 font-normal text-ink/60">· {stopEtaText(s.etaMinutes)}</span>}
            </span>
          </li>
        ))}
      </ol>
      <p className="text-xs text-ink/60">اول همهٔ بسته‌ها را به ترتیب بارگیری کنید، بعد به همان ترتیب تحویل بدهید.</p>
    </section>
  );
}
