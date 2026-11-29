import { useEffect, useState } from 'react';
import { getMe, type Me } from './api';
import AuthPage from './AuthPage';
import Dashboard from './Dashboard';

export default function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    getMe().then((res) => {
      if (!alive) return;
      setMe(res.data);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, []);

  if (loading) return <p className="p-6">در حال بارگذاری…</p>;
  if (!me) return <AuthPage onAuthed={setMe} />;
  return <Dashboard me={me} onLoggedOut={() => setMe(null)} />;
}
