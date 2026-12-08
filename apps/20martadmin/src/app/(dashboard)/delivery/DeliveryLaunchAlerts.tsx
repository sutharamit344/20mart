'use client';

import { useState } from 'react';
import { api, errMsg } from '../../../lib/api';
import { inputCls } from '../../../components/ui';

const path = '/api/admin/delivery/interest/launch';
type Preview = {
  pincode: string;
  count: number;
  hasMore: boolean;
  blocked: string | null;
  confirmation: string;
  copy: { subject: string; paragraphs: string[]; cta: { label: string }; footnote: string };
};

export function DeliveryLaunchAlerts() {
  const [pin, setPin] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState('');
  const button = 'min-h-10 rounded-lg bg-brand-green px-3 py-2 text-xs font-bold text-white disabled:opacity-50';

  return (
    <div className="mt-4 space-y-3 border-t border-line pt-4">
      <div>
        <h2 className="text-sm font-bold text-ink">Delivery launch emails</h2>
        <p className="text-xs text-ink-600">Preview a one-time alert for people who requested updates for this PIN. Nothing is sent automatically when you change delivery settings.</p>
      </div>
      <form className="flex flex-wrap items-end gap-2" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true); setPreview(null); setConfirmed(false); setError(''); setResult('');
        try { setPreview(await api<Preview>(`${path}?pincode=${encodeURIComponent(pin)}`)); }
        catch (e) { setError(errMsg(e)); }
        finally { setBusy(false); }
      }}>
        <label className="grid gap-1 text-xs font-semibold">
          PIN code for launch email
          <input className={inputCls} value={pin} required pattern="[1-9][0-9]{5}" inputMode="numeric" maxLength={6} disabled={busy}
            onChange={(e) => { setPin(e.target.value); setPreview(null); setConfirmed(false); setError(''); setResult(''); }} />
        </label>
        <button type="submit" disabled={busy} className={button}>Preview email</button>
      </form>
      {preview && <div className="space-y-2 rounded-xl border border-line bg-surface-muted p-3 text-xs">
        <p className="font-bold">{preview.count} {preview.count === 1 ? 'request' : 'requests'} for PIN {preview.pincode}{preview.hasMore ? ' (first batch)' : ''}</p>
        <p className="font-semibold">Subject: {preview.copy.subject}</p>
        {preview.copy.paragraphs.map((line) => <p key={line}>{line}</p>)}
        <p>Button: {preview.copy.cta.label}</p>
        <p>{preview.copy.footnote}</p>
        {preview.blocked && <p className="font-bold text-danger">{preview.blocked}</p>}
        {preview.count > 0 && !preview.blocked && <>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={confirmed} disabled={busy} onChange={(e) => setConfirmed(e.target.checked)} />
            <span>I reviewed this email and want to queue it for these {preview.count} requests.</span>
          </label>
          <button type="button" disabled={!confirmed || busy} className={button} onClick={async () => {
            setBusy(true); setError('');
            try {
              const sent = await api<{ queued: number; pincode: string; hasMore: boolean }>(path, {
                body: { pincode: preview.pincode, confirmation: preview.confirmation },
              });
              setResult(`${sent.queued} emails queued for PIN ${sent.pincode}. Check the Notifications log for delivery status.${sent.hasMore ? ' Preview again for the next batch.' : ''}`);
            } catch (e) { setError(errMsg(e)); }
            finally { setPreview(null); setConfirmed(false); setBusy(false); }
          }}>Queue launch emails</button>
        </>}
      </div>}
      {error && <p role="alert" className="text-xs font-bold text-danger">{error}</p>}
      {result && <p role="status" className="text-xs font-bold text-success">{result}</p>}
    </div>
  );
}
