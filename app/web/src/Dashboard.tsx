import { useEffect, useRef, useState } from 'react';
import { logout, type Me } from './api';
import { roleName } from './roles';
import DispatchPanel from './DispatchPanel';
import FinancePanel from './FinancePanel';
import ReportsPanel from './ReportsPanel';
import WalletPanel from './WalletPanel';
import PwaBar from './PwaBar';
import DriverPanel from './DriverPanel';
import DriverTripsPanel from './DriverTripsPanel';
import DriversReviewPanel from './DriversReviewPanel';
import NotificationBell from './NotificationBell';
import { pickTab } from './notifyUi';
import FareEstimatePanel from './FareEstimatePanel';
import PricingPanel from './PricingPanel';
import RegionsPanel from './RegionsPanel';
import TripPanel from './TripPanel';
import UsersTable from './UsersTable';

type Health = 'loading' | 'ok' | 'degraded' | 'down';
type Tab = 'home' | 'wallet' | 'finance' | 'reports' | 'trip' | 'drive' | 'dispatch' | 'users' | 'regions' | 'driver' | 'drivers' | 'fare' | 'pricing';

const modules = [
  { id: 'M0', name: 'هسته و دسترسی' },
  { id: 'M1', name: 'ناوگان و رانندگان' },
  { id: 'M2', name: 'مناطق' },
  { id: 'M3', name: 'سفر شهری' },
  { id: 'M4', name: 'مالی' },
];

const labels: Record<Health, string> = {
  loading: 'در حال بررسی…',
  ok: 'سرور و پایگاه داده سالم است',
  degraded: 'سرور فعال است ولی پایگاه داده پاسخ نمی‌دهد',
  down: 'سرور در دسترس نیست',
};

const dot: Record<Health, string> = {
  loading: 'bg-slate-400',
  ok: 'bg-route',
  degraded: 'bg-signal',
  down: 'bg-red-600',
};

function useHealth(): Health {
  const [state, setState] = useState<Health>('loading');
  useEffect(() => {
    let alive = true;
    const check = async () => {
      try {
        const res = await fetch('/api/health');
        const json = await res.json();
        if (alive) setState(json.status === 'ok' ? 'ok' : 'degraded');
      } catch {
        if (alive) setState('down');
      }
    };
    check();
    const timer = setInterval(check, 15000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);
  return state;
}

export default function Dashboard({ me, onLoggedOut }: { me: Me; onLoggedOut: () => void }) {
  const health = useHealth();
  const [tab, setTab] = useState<Tab>('home');
  const canUsers = me.globalPermissions.includes('users.view');
  const canRegions = me.permissions.includes('regions.view');
  const canDrivers = me.permissions.includes('drivers.view');
  const canPricing = me.permissions.includes('pricing.view');
  const canManagePricing = me.globalPermissions.includes('pricing.manage');
  const canCreateRegion = me.globalPermissions.includes('regions.create');
  const canRequestTrip = me.globalPermissions.includes('self.trips') || me.permissions.includes('self.trips');
  const isDriver = me.roles.some((r) => r.code === 'DRIVER');
  const canDispatch = me.permissions.includes('trips.manage');
  const canFinance = me.globalPermissions.includes('finance.view');
  const canManageFinance = me.globalPermissions.includes('finance.manage');
  const canReports = me.permissions.includes('reports.view') || me.globalPermissions.includes('reports.view');

  const nav: { id: Tab; label: string }[] = [{ id: 'home', label: 'خانه' }];
  if (canRequestTrip) nav.push({ id: 'trip', label: 'درخواست سفر' });
  if (isDriver) nav.push({ id: 'drive', label: 'سفرهای راننده' });
  if (canDispatch) nav.push({ id: 'dispatch', label: 'ارجاع سفر' });
  if (canRequestTrip || isDriver) nav.push({ id: 'wallet', label: 'کیف پول' });
  if (canReports) nav.push({ id: 'reports', label: 'گزارش‌ها' });
  if (canFinance) nav.push({ id: 'finance', label: 'مالی' });
  nav.push({ id: 'fare', label: 'برآورد کرایه' });
  nav.push({ id: 'driver', label: 'رانندگی' });
  if (canDrivers) nav.push({ id: 'drivers', label: 'رانندگان' });
  if (canPricing) nav.push({ id: 'pricing', label: 'قیمت‌گذاری' });
  if (canRegions) nav.push({ id: 'regions', label: 'مناطق' });
  if (canUsers) nav.push({ id: 'users', label: 'کاربران' });

  /** Opens the screen a notification is about (from the bell, or from a click on a system notification). */
  const openKind = (kind: string): boolean => {
    const t = pickTab(kind, nav.map((n) => n.id));
    if (!t) return false;
    setTab(t as Tab);
    return true;
  };
  const openRef = useRef(openKind);
  openRef.current = openKind;
  useEffect(() => {
    // a system notification clicked while the app is closed opens /?open=KIND; while it is open, the worker sends a message
    const params = new URLSearchParams(window.location.search);
    const kind = params.get('open');
    if (kind) {
      openRef.current(kind);
      params.delete('open');
      const rest = params.toString();
      window.history.replaceState(null, '', window.location.pathname + (rest ? `?${rest}` : '') + window.location.hash);
    }
    const onMessage = (e: MessageEvent) => {
      const d = e.data as { type?: string; kind?: unknown } | null;
      if (d?.type === 'open' && typeof d.kind === 'string') openRef.current(d.kind);
    };
    navigator.serviceWorker?.addEventListener('message', onMessage);
    return () => navigator.serviceWorker?.removeEventListener('message', onMessage);
  }, []);

  async function doLogout() {
    await logout();
    onLoggedOut();
  }

  const navButton = (n: { id: Tab; label: string }, extra: string) => (
    <button
      key={n.id}
      type="button"
      onClick={() => setTab(n.id)}
      aria-current={tab === n.id ? 'page' : undefined}
      className={`${extra} ${tab === n.id ? 'font-bold text-route' : ''}`}
    >
      {n.label}
    </button>
  );

  return (
    <div className="min-h-screen md:flex">
      <aside className="hidden flex-col gap-1 border-e border-ink/10 p-4 md:flex md:w-56">
        <h1 className="mb-4 text-xl font-bold">SmartTaxi</h1>
        {nav.map((n) => navButton(n, 'rounded-md px-3 py-2 text-start hover:bg-ink/5'))}
        <button type="button" onClick={doLogout} className="mt-auto rounded-md px-3 py-2 text-start text-ink/70 hover:bg-ink/5">
          خروج
        </button>
      </aside>

      <main className="max-w-3xl flex-1 p-4 pb-24 md:p-8 md:pb-8">
        <header className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold md:hidden">SmartTaxi</h1>
            <p className="font-semibold">{me.user.fullName}</p>
            <p className="text-sm text-ink/60">{me.roles.map((r) => roleName(r.code)).join('، ')}</p>
          </div>
          <div className="flex items-center gap-2">
            <NotificationBell onOpenKind={openKind} />
            <button type="button" onClick={doLogout} className="text-sm text-route underline md:hidden">
              خروج
            </button>
          </div>
        </header>

        <PwaBar />

        {tab === 'home' && (
          <>
            <section aria-live="polite" className="flex items-center gap-3 rounded-lg border border-ink/10 bg-white p-4">
              <span className={`size-3 rounded-full ${dot[health]}`} />
              <span>{labels[health]}</span>
            </section>

            <h2 className="mb-2 mt-8 font-semibold">ماژول‌ها</h2>
            <ul className="divide-y divide-ink/10 rounded-lg border border-ink/10 bg-white">
              {modules.map((m) => (
                <li key={m.id} className="flex items-center justify-between px-4 py-3">
                  <span>
                    {m.id} {m.name}
                  </span>
                  <span className="text-sm text-ink/60">{m.id === 'M0' || m.id === 'M1' || m.id === 'M2' || m.id === 'M3' ? 'در حال ساخت' : 'برنامه‌ریزی‌شده'}</span>
                </li>
              ))}
            </ul>
          </>
        )}

        {tab === 'trip' && canRequestTrip && <TripPanel />}
        {tab === 'drive' && isDriver && <DriverTripsPanel />}
        {tab === 'dispatch' && canDispatch && <DispatchPanel />}
        {tab === 'wallet' && (canRequestTrip || isDriver) && <WalletPanel />}
        {tab === 'reports' && canReports && <ReportsPanel />}
        {tab === 'finance' && canFinance && <FinancePanel canManage={canManageFinance} />}
        {tab === 'fare' && <FareEstimatePanel />}
        {tab === 'driver' && <DriverPanel />}
        {tab === 'pricing' && canPricing && <PricingPanel canManage={canManagePricing} />}
        {tab === 'drivers' && canDrivers && <DriversReviewPanel />}
        {tab === 'regions' && canRegions && <RegionsPanel canCreate={canCreateRegion} />}
        {tab === 'users' && canUsers && <UsersTable />}
      </main>

      <nav className="fixed inset-x-0 bottom-0 flex overflow-x-auto border-t border-ink/10 bg-white md:hidden">
        {nav.map((n) => navButton(n, 'min-w-fit flex-1 whitespace-nowrap px-3 py-3 text-center text-sm'))}
      </nav>
    </div>
  );
}
