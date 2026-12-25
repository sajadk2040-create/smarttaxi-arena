import { useCallback, useEffect, useState } from 'react';
import { listMyDocuments, myDocumentUrl, uploadMyDocument, type DocKind, type DriverDocument } from './api';
import { DOC_KINDS, docKindLabel, docStatusLabel, docStatusTone, resizeImage } from './documentUi';

/** The driver's own document photos: upload, replace, and see the reviewer's verdict. */
export default function DocumentsSection() {
  const [docs, setDocs] = useState<DriverDocument[] | null>(null);
  const [busy, setBusy] = useState<DocKind | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const r = await listMyDocuments();
    if (r.data) setDocs(r.data.items);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  async function pick(kind: DocKind, file: File | undefined) {
    if (!file) return;
    setBusy(kind);
    setError('');
    try {
      const blob = await resizeImage(file);
      const r = await uploadMyDocument(kind, blob);
      if (!r.ok) setError(r.message ?? 'ارسال تصویر انجام نشد');
    } catch {
      setError('خواندن تصویر انجام نشد؛ یک عکس JPG یا PNG انتخاب کنید.');
    }
    setBusy(null);
    await load();
  }

  if (docs === null) return null;
  return (
    <div className="rounded-lg border border-ink/10 bg-white p-4">
      <h2 className="font-semibold">عکس مدارک</h2>
      <p className="mb-3 text-sm text-ink/60">از گواهینامه، کارت و بیمهٔ خودرو عکس واضح بگیرید تا مدیر بررسی کند.</p>
      {error && (
        <p role="alert" className="mb-2 text-sm text-red-700">
          {error}
        </p>
      )}
      <ul className="divide-y divide-ink/10">
        {DOC_KINDS.map((kind) => {
          const d = docs.find((x) => x.kind === kind);
          return (
            <li key={kind} className="flex items-center gap-3 py-3">
              {d ? (
                <img src={myDocumentUrl(kind, d.uploadedAt)} alt={docKindLabel[kind]} className="h-14 w-20 shrink-0 rounded-md border border-ink/10 object-cover" />
              ) : (
                <div className="grid h-14 w-20 shrink-0 place-items-center rounded-md border border-dashed border-ink/20 text-xs text-ink/40">بدون عکس</div>
              )}
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-medium">{docKindLabel[kind]}</p>
                {d && <p className={docStatusTone[d.status]}>{docStatusLabel[d.status]}</p>}
                {d?.status === 'REJECTED' && d.reviewNote && <p className="text-red-700">دلیل: {d.reviewNote}</p>}
              </div>
              <label className="shrink-0 cursor-pointer rounded-md border border-ink/20 px-3 py-1.5 text-sm has-[:disabled]:opacity-50">
                {busy === kind ? '…' : d ? 'تعویض عکس' : 'انتخاب عکس'}
                <input type="file" accept="image/*" className="sr-only" disabled={busy !== null} onChange={(e) => { void pick(kind, e.target.files?.[0]); e.target.value = ''; }} />
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
