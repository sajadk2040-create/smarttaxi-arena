import { useEffect, useState } from 'react';
import { listUsers, type UserRow } from './api';
import { roleName } from './roles';

export default function UsersTable() {
  const [rows, setRows] = useState<UserRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    listUsers().then((res) => {
      if (!alive) return;
      if (res.data) {
        setRows(res.data.items);
        setTotal(res.data.total);
      } else {
        setError(res.message ?? 'خطا در دریافت فهرست');
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  if (error) return <p role="alert" className="text-red-700">{error}</p>;
  if (!rows) return <p>در حال بارگذاری…</p>;

  return (
    <section>
      <h2 className="mb-2 font-semibold">کاربران ({total})</h2>
      <div className="overflow-x-auto rounded-lg border border-ink/10 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-ink/5 text-start">
            <tr>
              <th className="px-3 py-2 text-start">نام</th>
              <th className="px-3 py-2 text-start">موبایل</th>
              <th className="px-3 py-2 text-start">نقش</th>
              <th className="px-3 py-2 text-start">وضعیت</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink/10">
            {rows.map((u) => (
              <tr key={u.id}>
                <td className="px-3 py-2">{u.fullName}</td>
                <td className="px-3 py-2" dir="ltr">{u.mobile}</td>
                <td className="px-3 py-2">{u.roles.map(roleName).join('، ')}</td>
                <td className="px-3 py-2">{u.status === 'ACTIVE' ? 'فعال' : u.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
