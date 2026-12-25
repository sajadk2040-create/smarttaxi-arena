import { useState } from 'react';
import { getTripEta, type TripEtaView } from './api';
import { etaHeadline, etaSteps, roundPosition } from './etaUi';
import { usePolling } from './usePolling';

/** When the driver arrives, counting the other parcels the driver carries; asks again every 20 seconds. */
export default function EtaCard({ tripId, isDelivery }: { tripId: string; isDelivery: boolean }) {
  const [v, setV] = useState<TripEtaView | null>(null);
  usePolling(async () => {
    const r = await getTripEta(tripId);
    if (r.data) setV(r.data);
  }, 20000);
  if (!v || !v.inRound) return null;
  const head = etaHeadline(v, isDelivery);
  const steps = etaSteps(v);
  if (!head) return null;
  return (
    <section className="grid gap-1 rounded-md border border-route/30 bg-route/5 p-3 text-sm" aria-live="polite">
      <p className="text-base font-semibold text-route">{head}</p>
      {roundPosition(v) && <p className="text-ink/60">{roundPosition(v)}</p>}
      {steps.length > 0 && (
        <ol className="mt-1 grid gap-0.5 text-ink/70">
          {steps.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ol>
      )}
    </section>
  );
}
