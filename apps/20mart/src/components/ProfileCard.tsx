'use client';

import React, { useEffect, useState } from 'react';
import { Button, Input } from '@20mart/ui';
import { CheckCircle2, Pencil } from 'lucide-react';
import { storeApi, StoreApiError, useStore } from '../lib/store';
import { mobileChangeHandler } from '../lib/mobile-input';
import { AccountFormDialog } from './AccountFormDialog';

interface ProfileResponse {
  name: string | null;
  email: string | null;
  createdAt: string;
  profile: { phone: string | null } | null;
}

function stripCountryCode(phone: string | null | undefined): string {
  return (phone ?? '').replace(/^\+?91(?=\d{10}$)/, '');
}

function formatIndianMobile(phone: string | null | undefined): string {
  const digits = stripCountryCode(phone).replace(/\D/g, '');
  if (digits.length === 10) return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
  return phone?.trim() || '';
}

function formatMemberSince(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });
}

export function ProfileCard() {
  const { user, showToast, refreshUser } = useStore();

  const [editing, setEditing] = useState(false);
  const [savedName, setSavedName] = useState(user?.name ?? '');
  const [savedPhone, setSavedPhone] = useState('');
  const [email, setEmail] = useState(user?.email ?? '');
  const [createdAt, setCreatedAt] = useState<string | null>(null);

  const [name, setName] = useState(user?.name ?? '');
  const [phone, setPhone] = useState('');
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  useEffect(() => {
    if (user) {
      setEmail(user.email ?? '');
    }
  }, [user]);

  useEffect(() => {
    let active = true;
    storeApi<ProfileResponse>('/api/account/profile')
      .then((p) => {
        if (!active) return;
        const nextName = p.name ?? '';
        const nextPhone = stripCountryCode(p.profile?.phone);
        setSavedName(nextName);
        setSavedPhone(nextPhone);
        setName(nextName);
        setPhone(nextPhone);
        setEmail(p.email ?? '');
        setCreatedAt(p.createdAt ?? null);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const startEdit = () => {
    setName(savedName);
    setPhone(savedPhone);
    setErrors({});
    setSaveError('');
    setEditing(true);
  };

  const handleCancel = () => {
    if (isSaving) return;
    setName(savedName);
    setPhone(savedPhone);
    setErrors({});
    setEditing(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setIsSaving(true);
    setSaveError('');
    setErrors({});
    try {
      const updated = await storeApi<ProfileResponse>('/api/account/profile', {
        method: 'PATCH',
        body: { name, phone },
      });
      const nextName = updated.name ?? name.trim();
      const nextPhone = stripCountryCode(updated.profile?.phone ?? phone);
      setSavedName(nextName);
      setSavedPhone(nextPhone);
      setName(nextName);
      setPhone(nextPhone);
      await refreshUser();
      showToast('Profile saved');
      setEditing(false);
    } catch (err) {
      if (err instanceof StoreApiError) setErrors(err.fieldErrors);
      setSaveError(err instanceof Error ? err.message : 'Could not save profile');
    } finally {
      setIsSaving(false);
    }
  };

  const displayPhone = formatIndianMobile(savedPhone);
  const verifiedPhone = stripCountryCode(user?.phoneNumber);
  const isPhoneVerified = Boolean(savedPhone && verifiedPhone && savedPhone === verifiedPhone);

  return (
    <div className="section-card">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-bold uppercase tracking-wider text-ink-500">Your details</h2>
          <button
            type="button"
            onClick={startEdit}
            aria-label="Edit your details"
            aria-haspopup="dialog"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-500 transition-colors hover:bg-surface-muted hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-orange/50"
          >
            <Pencil className="h-4 w-4" aria-hidden />
          </button>
      </div>

      {editing && <AccountFormDialog title="Edit your details" onDismiss={handleCancel} saving={isSaving}>
        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <Input
              label="Full Name"
              className="h-11"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
            {errors.name?.[0] && <p className="mt-1 text-2xs font-medium text-danger">{errors.name[0]}</p>}
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-ink-700" htmlFor="profile-mobile">
              Mobile Number
            </label>
            <div className="relative flex items-center">
              <span className="absolute left-3.5 text-sm font-semibold text-ink-500">+91</span>
              <input
                id="profile-mobile"
                type="tel"
                inputMode="numeric"
                value={phone}
                onChange={mobileChangeHandler(phone, setPhone)}
                placeholder="10-digit mobile number"
                className="h-11 w-full rounded-xl border border-line bg-surface pl-12 pr-3 text-sm font-semibold text-ink focus:border-brand-orange focus:outline-none"
              />
            </div>
            {errors.phone?.[0] && <p className="mt-1 text-2xs font-medium text-danger">{errors.phone[0]}</p>}
          </div>

          {saveError && <p role="alert" className="text-xs text-danger">{saveError}</p>}
          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <Button type="button" size="md" variant="outline" onClick={handleCancel} disabled={isSaving}>
              Cancel
            </Button>
            <Button type="submit" size="md" variant="brand" isLoading={isSaving}>
              Save
            </Button>
          </div>
        </form>
      </AccountFormDialog>}
        <dl className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="min-w-0">
            <dt className="text-2xs font-medium text-ink-500">Name</dt>
            <dd className={`mt-0.5 truncate text-sm font-semibold ${savedName ? 'text-ink' : 'text-ink-400'}`}>
              {savedName || 'Add your name'}
            </dd>
          </div>

          <div className="min-w-0">
            <dt className="text-2xs font-medium text-ink-500">Mobile</dt>
            <dd className="mt-0.5 flex flex-wrap items-center gap-2 text-sm font-semibold text-ink">
              {displayPhone ? (
                <span>{displayPhone}</span>
              ) : (
                <span className="text-ink-400">Not added</span>
              )}
              {isPhoneVerified && (
                <span className="inline-flex items-center gap-1 rounded-full bg-success-soft px-2 py-0.5 text-2xs font-semibold text-success">
                  <CheckCircle2 className="h-3 w-3" aria-hidden /> Verified
                </span>
              )}
            </dd>
          </div>

          <div className="min-w-0">
            <dt className="text-2xs font-medium text-ink-500">Email</dt>
            <dd className="mt-0.5 flex flex-wrap items-center gap-2 text-sm font-semibold text-ink">
              {email ? (
                <>
                  <span className="min-w-0 truncate">{email}</span>
                  {user?.hasGoogle && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-success-soft px-2 py-0.5 text-2xs font-semibold text-success">
                      <CheckCircle2 className="h-3 w-3" aria-hidden /> Google
                    </span>
                  )}
                </>
              ) : (
                <span className="text-ink-400">Not added</span>
              )}
            </dd>
          </div>

          <div className="min-w-0">
            <dt className="text-2xs font-medium text-ink-500">Member since</dt>
            <dd className="mt-0.5 text-sm font-semibold text-ink">{formatMemberSince(createdAt)}</dd>
          </div>
        </dl>
    </div>
  );
}
