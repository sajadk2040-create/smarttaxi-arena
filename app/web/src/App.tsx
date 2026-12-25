import { useEffect, useState } from 'react';
import { getMe, type Me } from './api';
import AuthPage from './AuthPage';
import Dashboard from './Dashboard';
import TrackPage from './TrackPage';
import { trackToken } from './trackUi';

/** The recipient of a delivery opens a link of the form /t/<secret>: that page needs no login. Everything else is the app. */
export default function App() {
  const token = trackToken(window.location.pathname);
  return token ? <TrackPage token={token} /> : <MainApp />;
}

function MainApp() {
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
