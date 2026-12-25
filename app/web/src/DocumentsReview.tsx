import { useCallback, useEffect, useState } from 'react';
import { driverDocumentUrl, listDriverDocuments, reviewDocument, type DocKind, type DriverDocument } from './api';
import { DOC_KINDS, docKindLabel, docStatusLabel, docStatusTone } from './documentUi';

/** For a manager looking at one driver: the photos and a verdict per document. */
export default function DocumentsReview({ driverId }: { driverId: string }) {
  const [docs, setDocs] = useState<DriverDocument[] | null>(null);
  const [rejecting, setRejecting] = useState<DocKind | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const r = await listDriverDocuments(driverId);
    if (r.data) setDocs(r.data.items);
    else setError(r.message ?? 'خواندن مدارک انجام نشد');
  }, [driverId]);
  useEffect(() => {
    load();
  }, [load]);

  async function decide(kind: DocKind, decision: 'APPROVE' | 'REJECT') {
    setBusy(true);
    setError('');
    const r = await reviewDocument(driverId, kind, decision, decision === 'REJECT' ? note.trim() : undefined);
    setBusy(false);
    if (!r.ok) {
      setError(r.message ?? 'ثبت نظر انجام نشد');
      return;
    }
    setRejecting(null);
    setNote('');
    await load();
  }

  if (docs === null) return error ? <p className="text-red-700">{error}</p> : null;
  return (
    <div className="grid gap-2">
      <p className="font-semibold">عکس مدارک</p>
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      {DOC_KINDS.map((kind) => {
        const d = docs.find((x) => x.kind === kind);
        return (
          <div key={kind} className="flex flex-wrap items-center gap-3 rounded-md bg-white p-2">
            {d ? (
              <a href={driverDocumentUrl(driverId, kind, d.uploadedAt)} target="_blank" rel="noreferrer">
                <img src={driverDocumentUrl(driverId, kind, d.uploadedAt)} alt={docKindLabel[kind]} className="h-14 w-20 rounded-md border border-ink/10 object-cover" />
              </a>
            ) : (
              <div className="grid h-14 w-20 place-items-center rounded-md border border-dashed border-ink/20 text-xs text-ink/40">ندارد</div>
            )}
            <div className="min-w-0 flex-1">
              <p className="font-medium">{docKindLabel[kind]}</p>
              <p className={d ? docStatusTone[d.status] : 'text-ink/50'}>{d ? docStatusLabel[d.status] : 'ارسال نشده'}</p>
              {d?.reviewNote && <p className="text-ink/60">{d.reviewNote}</p>}
            </div>
            {d && rejecting !== kind && (
              <span className="flex gap-2">
                <button type="button" disabled={busy || d.status === 'APPROVED'} onClick={() => decide(kind, 'APPROVE')} className="rounded-md border border-ink/20 px-3 py-1 disabled:opacity-50">
                  تأیید
                </button>
                <button type="button" disabled={busy} onClick={() => setRejecting(kind)} className="rounded-md border border-red-300 px-3 py-1 text-red-700 disabled:opacity-50">
                  رد
                </button>
              </span>
            )}
            {d && rejecting === kind && (
              <span className="flex w-full gap-2">
                <input
                  className="min-w-0 flex-1 rounded-md border border-ink/20 px-2 py-1"
                  placeholder="دلیل رد (حداقل ۳ حرف)"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={200}
                />
                <button type="button" disabled={busy || note.trim().length < 3} onClick={() => decide(kind, 'REJECT')} className="rounded-md bg-red-700 px-3 py-1 text-white disabled:opacity-50">
                  ثبت
                </button>
                <button type="button" onClick={() => setRejecting(null)} className="px-2 text-ink/60">
                  انصراف
                </button>
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
