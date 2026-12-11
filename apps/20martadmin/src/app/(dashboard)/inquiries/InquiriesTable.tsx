'use client';

import React, { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Modal } from '@20mart/ui';
import { api, errMsg } from '../../../lib/api';
import { useAdmin } from '../../../lib/admin-store';
import { inputCls, labelCls, StatusBadge, Table, TableEmpty, TBody, Td, Th, THead, textareaCls } from '../../../components/ui';

interface Inquiry {
  id: string;
  ticketNumber: string;
  name: string;
  email: string;
  phone: string | null;
  subject: string;
  message: string;
  quoteProductName: string | null;
  quoteProductSku: string | null;
  quoteQuantity: number | null;
  quotePincode: string | null;
  status: 'NEW' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED';
  priority: 'LOW' | 'NORMAL' | 'HIGH';
  adminNotes: string | null;
  userId: string | null;
  createdAt: string;
}

const statusTone = (s: string) => (s === 'NEW' ? 'FEATURED' : s === 'IN_PROGRESS' ? 'LOW' : s === 'RESOLVED' ? 'ACTIVE' : 'INACTIVE');
const nice = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace('_', ' ');
const when = (d: string) => new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

export function InquiriesTable({ items, canManage }: { items: Inquiry[]; canManage: boolean }) {
  const [open, setOpen] = useState<Inquiry | null>(null);
  return (
    <>
      <Table minWidth={1000}>
        <THead>
          <Th>Ticket</Th>
          <Th>From</Th>
          <Th>Subject</Th>
          <Th>Product</Th>
          <Th>Qty</Th>
          <Th>PIN</Th>
          <Th>Received</Th>
          <Th>Priority</Th>
          <Th>Status</Th>
        </THead>
        <TBody>
          {items.length === 0 && <TableEmpty colSpan={9} title="No inquiries" description="Messages sent from the storefront contact form appear here." />}
          {items.map((i) => (
            <tr key={i.id} className="cursor-pointer hover:bg-surface-muted/60" onClick={() => setOpen(i)}>
              <Td className="whitespace-nowrap font-mono text-2xs font-bold text-ink">
                {/* The row is clickable for mouse users; this button makes it reachable by keyboard. */}
                <button type="button" className="rounded underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-orange/50" onClick={(e) => { e.stopPropagation(); setOpen(i); }} aria-label={'Open inquiry ' + i.ticketNumber}>
                  {i.ticketNumber}
                </button>
              </Td>
              <Td>
                <p className="max-w-[14rem] break-words font-semibold text-ink-800">{i.name}</p>
                <p className="max-w-[14rem] break-all text-2xs text-ink-400">
                  {i.email}
                  {i.userId ? ' · customer' : ''}
                </p>
              </Td>
              <Td className="max-w-[16rem]">
                <p className="truncate font-semibold text-ink-800">{i.subject}</p>
                <p className="truncate text-2xs text-ink-400">{i.message}</p>
              </Td>
              <Td className="max-w-[13rem] break-words">{i.quoteProductName ?? '-'}{i.quoteProductSku && <span className="block text-2xs text-ink-400">{i.quoteProductSku}</span>}</Td>
              <Td>{i.quoteQuantity ?? '-'}</Td>
              <Td>{i.quotePincode ?? '-'}</Td>
              <Td className="whitespace-nowrap text-ink-500">{when(i.createdAt)}</Td>
              <Td>
                <StatusBadge status={i.priority === 'HIGH' ? 'OUT' : i.priority === 'LOW' ? 'INACTIVE' : 'DRAFT'} label={nice(i.priority)} />
              </Td>
              <Td>
                <StatusBadge status={statusTone(i.status)} label={nice(i.status)} />
              </Td>
            </tr>
          ))}
        </TBody>
      </Table>
      {open && <InquiryDetail key={open.id} inquiry={open} canManage={canManage} onDone={() => setOpen(null)} />}
    </>
  );
}

function InquiryDetail({ inquiry, canManage, onDone }: { inquiry: Inquiry; canManage: boolean; onDone: () => void }) {
  const router = useRouter();
  const { showToast } = useAdmin();
  const [status, setStatus] = useState(inquiry.status);
  const [priority, setPriority] = useState(inquiry.priority);
  const [notes, setNotes] = useState(inquiry.adminNotes ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const ids = useId();
  const formId = ids + 'form';

  const save = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await api(`/api/admin/inquiries/${inquiry.id}`, { method: 'PATCH', body: { status, priority, adminNotes: notes } });
      showToast('Inquiry updated');
      onDone();
      router.refresh();
    } catch (err) {
      // Keep the dialog open with the message so the edits are not lost.
      setError(errMsg(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onDone}
      dismissible={!saving}
      maxWidth="lg"
      title={`Inquiry ${inquiry.ticketNumber}`}
      footer={canManage ? (
        <div className="flex justify-end gap-2">
          <Button type="button" size="sm" variant="outline" disabled={saving} onClick={onDone}>Cancel</Button>
          <Button type="submit" form={formId} size="sm" variant="brand" isLoading={saving}>Save</Button>
        </div>
      ) : undefined}
    >
    <div className="space-y-3 text-xs">
      <div className="rounded-lg bg-surface-page p-3 space-y-0.5">
        <p className="break-words font-bold text-ink">{inquiry.name}</p>
        <p className="break-all">
          <a href={`mailto:${inquiry.email}`} className="text-brand-green underline">
            {inquiry.email}
          </a>
          {inquiry.phone && <span className="text-ink-600"> · +91 {inquiry.phone}</span>}
        </p>
        <p className="text-2xs text-ink-400">{when(inquiry.createdAt)}</p>
      </div>
      <div>
        <p className="break-words font-bold text-ink">{inquiry.subject}</p>
        {inquiry.quoteProductName && <dl className="mt-2 grid grid-cols-2 gap-2 rounded-lg bg-surface-page p-2 sm:grid-cols-[2fr_1fr_1fr]">
          <div className="col-span-2 sm:col-span-1"><dt className="text-ink-500">Product</dt><dd className="font-semibold break-words">{inquiry.quoteProductName}{inquiry.quoteProductSku ? " (" + inquiry.quoteProductSku + ")" : ""}</dd></div>
          <div><dt className="text-ink-500">Qty</dt><dd className="font-semibold">{inquiry.quoteQuantity}</dd></div>
          <div><dt className="text-ink-500">PIN</dt><dd className="font-semibold">{inquiry.quotePincode ?? "Not selected"}</dd></div>
        </dl>}
        {inquiry.message && <p className="mt-1 whitespace-pre-wrap break-words text-ink-700">{inquiry.message}</p>}
      </div>
      {canManage ? (
        <form id={formId} onSubmit={save} className="space-y-2 border-t border-line-subtle pt-3">
          <fieldset disabled={saving} className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor={ids + 'status'} className={labelCls}>Status</label>
              <select id={ids + 'status'} className={inputCls} value={status} onChange={(e) => setStatus(e.target.value as Inquiry['status'])}>
                {['NEW', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'].map((s) => (
                  <option key={s} value={s}>
                    {nice(s)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor={ids + 'priority'} className={labelCls}>Priority</label>
              <select id={ids + 'priority'} className={inputCls} value={priority} onChange={(e) => setPriority(e.target.value as Inquiry['priority'])}>
                {['HIGH', 'NORMAL', 'LOW'].map((s) => (
                  <option key={s} value={s}>
                    {nice(s)}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label htmlFor={ids + 'notes'} className={labelCls}>Internal notes</label>
            <textarea id={ids + 'notes'} className={textareaCls} rows={3} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          </fieldset>
          {error && <p role="alert" className="rounded-lg border border-danger-line bg-danger-soft p-2 text-danger">{error}</p>}
        </form>
      ) : (
        inquiry.adminNotes && <p className="whitespace-pre-wrap break-words rounded-lg bg-warning-soft p-2 text-warning">Notes: {inquiry.adminNotes}</p>
      )}
    </div>
    </Modal>
  );
}
