import { useEffect, useState } from 'react';
import { logout, type Me } from './api';
import { roleName } from './roles';
import RegionsPanel from './RegionsPanel';
import UsersTable from './UsersTable';

type Health = 'loading' | 'ok' | 'degraded' | 'down';
type Tab = 'home' | 'users' | 'regions';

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
  const canCreateRegion = me.globalPermissions.includes('regions.create');

  const nav: { id: Tab; label: string }[] = [{ id: 'home', label: 'خانه' }];
  if (canRegions) nav.push({ id: 'regions', label: 'مناطق' });
  if (canUsers) nav.push({ id: 'users', label: 'کاربران' });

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
          <button type="button" onClick={doLogout} className="text-sm text-route underline md:hidden">
            خروج
          </button>
        </header>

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
                  <span className="text-sm text-ink/60">{m.id === 'M0' || m.id === 'M2' ? 'در حال ساخت' : 'برنامه‌ریزی‌شده'}</span>
                </li>
              ))}
            </ul>
          </>
        )}

        {tab === 'regions' && canRegions && <RegionsPanel canCreate={canCreateRegion} />}
        {tab === 'users' && canUsers && <UsersTable />}
      </main>

      <nav className="fixed inset-x-0 bottom-0 flex border-t border-ink/10 bg-white md:hidden">
        {nav.map((n) => navButton(n, 'flex-1 py-3 text-center text-sm'))}
      </nav>
    </div>
  );
}
