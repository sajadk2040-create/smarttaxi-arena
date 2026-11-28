import { useEffect, useState } from 'react';

type Health = 'loading' | 'ok' | 'degraded' | 'down';

const navItems = ['خانه', 'سفرها', 'رانندگان', 'مالی'];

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

export default function App() {
  const state = useHealth();

  return (
    <div className="min-h-screen md:flex">
      <aside className="hidden md:flex md:w-56 flex-col gap-1 border-e border-ink/10 p-4">
        <h1 className="mb-4 text-xl font-bold">SmartTaxi</h1>
        {navItems.map((n) => (
          <button key={n} type="button" className="rounded-md px-3 py-2 text-start hover:bg-ink/5">
            {n}
          </button>
        ))}
      </aside>

      <main className="max-w-3xl flex-1 p-4 pb-24 md:p-8 md:pb-8">
        <h1 className="mb-3 text-lg font-bold md:hidden">SmartTaxi</h1>

        <section
          aria-live="polite"
          className="flex items-center gap-3 rounded-lg border border-ink/10 bg-white p-4"
        >
          <span className={`size-3 rounded-full ${dot[state]}`} />
          <span>{labels[state]}</span>
        </section>

        <h2 className="mb-2 mt-8 font-semibold">ماژول‌ها</h2>
        <ul className="divide-y divide-ink/10 rounded-lg border border-ink/10 bg-white">
          {modules.map((m) => (
            <li key={m.id} className="flex items-center justify-between px-4 py-3">
              <span>
                {m.id} {m.name}
              </span>
              <span className="text-sm text-ink/60">برنامه‌ریزی‌شده</span>
            </li>
          ))}
        </ul>
      </main>

      <nav className="fixed inset-x-0 bottom-0 flex border-t border-ink/10 bg-white md:hidden">
        {navItems.map((n) => (
          <button key={n} type="button" className="flex-1 py-3 text-center text-sm">
            {n}
          </button>
        ))}
      </nav>
    </div>
  );
}
