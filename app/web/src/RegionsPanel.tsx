import { lazy, Suspense, useCallback, useEffect, useState, type FormEvent } from 'react';
import { createRegion, listRegions, type Region } from './api';

const RegionMapEditor = lazy(() => import('./RegionMapEditor'));

const input =
  'w-full rounded-md border border-ink/20 bg-white px-3 py-2 focus-visible:outline-2 focus-visible:outline-route';

export default function RegionsPanel({ canCreate }: { canCreate: boolean }) {
  const [items, setItems] = useState<Region[] | null>(null);
  const [error, setError] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [color, setColor] = useState('#2563eb');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Region | null>(null);

  const load = useCallback(async () => {
    const res = await listRegions();
    if (res.data) {
      setItems(res.data.items);
      setError('');
    } else {
      setError(res.message ?? 'خطا در دریافت مناطق');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await createRegion({ code, name, color });
    setBusy(false);
    if (!res.ok) {
      setError(res.message ?? 'ساخت منطقه انجام نشد');
      return;
    }
    setCode('');
    setName('');
    await load();
  }

  if (editing) {
    return (
      <Suspense fallback={<p>در حال بارگذاری نقشه…</p>}>
        <RegionMapEditor region={editing} onClose={() => setEditing(null)} />
      </Suspense>
    );
  }

  return (
    <section>
      <h2 className="mb-2 font-semibold">مناطق</h2>

      {error && (
        <p role="alert" className="mb-3 text-sm text-red-700">
          {error}
        </p>
      )}

      {canCreate && (
        <form onSubmit={submit} className="mb-6 grid gap-3 rounded-lg border border-ink/10 bg-white p-4 sm:grid-cols-[1fr_2fr_auto_auto]">
          <label className="flex flex-col gap-1 text-sm">
            کد (انگلیسی)
            <input className={input} dir="ltr" value={code} onChange={(e) => setCode(e.target.value)} placeholder="SHIRAZ_CENTER" required />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            نام منطقه
            <input className={input} value={name} onChange={(e) => setName(e.target.value)} required />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            رنگ
            <input className="h-10 w-14 rounded-md border border-ink/20" type="color" value={color} onChange={(e) => setColor(e.target.value)} />
          </label>
          <button type="submit" disabled={busy} className="self-end rounded-md bg-route px-4 py-2 font-semibold text-white disabled:opacity-60">
            {busy ? '…' : 'افزودن'}
          </button>
        </form>
      )}

      {!items ? (
        !error && <p>در حال بارگذاری…</p>
      ) : items.length === 0 ? (
        <p className="text-ink/60">هنوز منطقه‌ای ثبت نشده است.</p>
      ) : (
        <ul className="divide-y divide-ink/10 rounded-lg border border-ink/10 bg-white">
          {items.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <span className="flex items-center gap-3">
                <span className="size-4 rounded-full border border-ink/20" style={{ background: r.color }} />
                <span>
                  <span className="font-semibold">{r.name}</span>
                  <span className="ms-2 text-sm text-ink/60" dir="ltr">
                    {r.code}
                  </span>
                </span>
              </span>
              <span className="flex items-center gap-3 text-sm text-ink/60">
                {r.status === 'ACTIVE' ? 'فعال' : 'غیرفعال'}
                <button type="button" onClick={() => setEditing(r)} className="rounded-md border border-ink/20 px-3 py-1 text-ink">
                  محدوده
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
