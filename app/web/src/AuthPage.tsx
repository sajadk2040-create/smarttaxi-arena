import { useState, type FormEvent } from 'react';
import { getMe, login, register, type Me } from './api';

const input =
  'w-full rounded-md border border-ink/20 bg-white px-3 py-2 focus-visible:outline-2 focus-visible:outline-route';

export default function AuthPage({ onAuthed }: { onAuthed: (me: Me) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [fullName, setFullName] = useState('');
  const [mobile, setMobile] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    const res =
      mode === 'login' ? await login(mobile, password) : await register(fullName, mobile, password);
    if (!res.ok) {
      setError(res.message ?? 'خطای نامشخص');
      setBusy(false);
      return;
    }
    const me = await getMe();
    setBusy(false);
    if (me.data) onAuthed(me.data);
    else setError(me.message ?? 'ورود انجام نشد');
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center p-4">
      <h1 className="mb-1 text-2xl font-bold">SmartTaxi</h1>
      <p className="mb-6 text-ink/70">{mode === 'login' ? 'ورود به حساب' : 'ساخت حساب مسافر'}</p>

      <form onSubmit={submit} className="flex flex-col gap-3 rounded-lg border border-ink/10 bg-white p-4">
        {mode === 'register' && (
          <label className="flex flex-col gap-1 text-sm">
            نام و نام خانوادگی
            <input
              className={input}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              autoComplete="name"
              required
            />
          </label>
        )}
        <label className="flex flex-col gap-1 text-sm">
          شماره موبایل
          <input
            className={input}
            dir="ltr"
            inputMode="tel"
            value={mobile}
            onChange={(e) => setMobile(e.target.value)}
            autoComplete="tel"
            placeholder="09123456789"
            required
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          رمز عبور {mode === 'register' && <span className="text-ink/60">(حداقل ۸ نویسه)</span>}
          <input
            className={input}
            dir="ltr"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            required
          />
        </label>

        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={busy}
          className="rounded-md bg-route px-4 py-2 font-semibold text-white disabled:opacity-60"
        >
          {busy ? 'لطفاً صبر کنید…' : mode === 'login' ? 'ورود' : 'ثبت‌نام'}
        </button>
      </form>

      <button
        type="button"
        className="mt-4 text-sm text-route underline"
        onClick={() => {
          setMode(mode === 'login' ? 'register' : 'login');
          setError('');
        }}
      >
        {mode === 'login' ? 'حساب ندارید؟ ثبت‌نام' : 'حساب دارید؟ ورود'}
      </button>
    </main>
  );
}
