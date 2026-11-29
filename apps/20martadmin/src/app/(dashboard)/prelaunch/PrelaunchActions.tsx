'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@20mart/ui';
import { api, errMsg } from '../../../lib/api';
import { useAdmin } from '../../../lib/admin-store';

/** Two-step inline confirmation (no browser dialogs). */
function ConfirmAction({ label, confirmLabel, warning, run }: { label: string; confirmLabel: string; warning: string; run: () => Promise<string> }) {
  const router = useRouter();
  const { showToast } = useAdmin();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!confirming) {
    return (
      <Button type="button" variant="secondary" size="sm" onClick={() => setConfirming(true)}>
        {label}
      </Button>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-danger/30 bg-danger-soft p-2 text-xs text-danger">
      <span className="max-w-md">{warning}</span>
      <Button
        type="button"
        size="sm"
        variant="danger"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            showToast(await run());
            router.refresh();
          } catch (e) {
            showToast(errMsg(e));
          } finally {
            setBusy(false);
            setConfirming(false);
          }
        }}
      >
        {busy ? 'Working…' : confirmLabel}
      </Button>
      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>
        Cancel
      </Button>
    </div>
  );
}

export function EraseRegistrationButton({ id }: { id: string }) {
  return (
    <ConfirmAction
      label="Erase personal data"
      confirmLabel="Yes, erase"
      warning="Removes name, mobile, area and account link, and cancels the reward. Products, PIN code and history stay as anonymous demand data. This cannot be undone."
      run={async () => {
        await api(`/api/admin/prelaunch/${id}/erase`, { method: 'POST', body: {} });
        return 'Personal data erased';
      }}
    />
  );
}

export function PurgeExpiredButton({ eligible, months }: { eligible: number; months: number }) {
  if (eligible === 0) return <span className="text-2xs text-ink-400">No registrations past the {months}-month retention period</span>;
  return (
    <ConfirmAction
      label={`Purge ${eligible} expired`}
      confirmLabel={`Anonymise ${eligible}`}
      warning={`Anonymises ${eligible} registration(s) last submitted more than ${months} months ago. Their rewards are cancelled. This cannot be undone.`}
      run={async () => {
        const r = await api<{ anonymised: number }>('/api/admin/prelaunch/purge', { method: 'POST', body: {} });
        return `${r.anonymised} registration(s) anonymised`;
      }}
    />
  );
}
