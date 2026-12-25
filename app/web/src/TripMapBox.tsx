import { lazy, Suspense } from 'react';
import type { TripStatus } from './api';
import type { MapViewer } from './tripMapUi';

// the map (and its library) is fetched only when someone has a trip to look at
const TripMap = lazy(() => import('./TripMap'));

export default function TripMapBox({ tripId, status, viewer, tall = false }: { tripId: string; status: TripStatus; viewer: MapViewer; tall?: boolean }) {
  return (
    <Suspense fallback={<p className="text-sm text-ink/60">در حال بارگذاری نقشه…</p>}>
      <TripMap key={tripId} tripId={tripId} status={status} viewer={viewer} tall={tall} />
    </Suspense>
  );
}
