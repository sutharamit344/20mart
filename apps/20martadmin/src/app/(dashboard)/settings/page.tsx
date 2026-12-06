import Link from 'next/link';
import { enabledPaymentMethods, env, getAnalyticsSettings, getConfigSection, getRewardSettings, getStoreSettings, listConfigHistory } from '@20mart/server';
import { requireAdminPage } from '@20mart/server/next';
import { isOrderingPaused } from '@20mart/shared';
import { AccessDenied, PageHeader, Panel, Table, TableEmpty, TBody, Td, Th, THead } from '../../../components/ui';
import { RewardSettingsForm } from '../prelaunch/rewards/RewardsClient';
import { AnalyticsSettingsForm, CampaignLinkBuilder, LaunchTargetForm, PrelaunchModeToggle } from './SettingsClient';

export const dynamic = 'force-dynamic';

const TABS = [
  { key: 'prelaunch', label: 'Pre-launch' },
  { key: 'rewards', label: 'Launch rewards' },
  { key: 'analytics', label: 'Analytics & privacy' },
  { key: 'links', label: 'Campaign links' },
  { key: 'history', label: 'Change history' },
] as const;
type Tab = (typeof TABS)[number]['key'];

const when = (d: Date) => d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const show = (v: unknown) => (Array.isArray(v) ? v.join(', ') : String(v));

/** Admin Settings: versioned business settings in one place (each section keeps its own permission). */
export default async function SettingsPage(props: { searchParams: Promise<Record<string, string | undefined>> }) {
  const searchParams = await props.searchParams;
  const ctx = await requireAdminPage();
  if (!ctx.permissions.has('settings.view')) return <AccessDenied permission="settings.view" />;
  const tab: Tab = (TABS.find((t) => t.key === searchParams.tab)?.key ?? 'prelaunch') as Tab;
  const canUpdate = ctx.permissions.has('settings.update');

  return (
    <div className="space-y-3 sm:space-y-4">
      <PageHeader
        title="Settings"
        description="Business settings for 20Mart. Every change is versioned and logged. Delivery fees, PIN codes and payments stay under Delivery & payments."
        actions={
          <Link href="/delivery" className="text-xs font-semibold text-brand-orange-600 hover:underline">
            Delivery & payments →
          </Link>
        }
      />
      <nav aria-label="Settings sections" className="flex flex-wrap gap-1 border-b border-line">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={`/settings?tab=${t.key}`}
            aria-current={tab === t.key ? 'page' : undefined}
            className={`-mb-px border-b-2 px-2.5 py-1.5 text-xs font-bold ${tab === t.key ? 'border-brand-green text-brand-green' : 'border-transparent text-ink-500 hover:text-ink-800'}`}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {tab === 'prelaunch' && <PrelaunchTab canUpdate={canUpdate} />}
      {tab === 'rewards' && <RewardsTab canEdit={ctx.permissions.has('prelaunch.rewards.configure')} />}
      {tab === 'analytics' && <AnalyticsTab canEdit={ctx.permissions.has('analytics.manage')} />}
      {tab === 'links' && <CampaignLinkBuilder storeUrl={env().APP_URL} />}
      {tab === 'history' && <HistoryTab />}
    </div>
  );
}

async function PrelaunchTab({ canUpdate }: { canUpdate: boolean }) {
  const [store, target] = await Promise.all([getStoreSettings(), getConfigSection('prelaunch_target')]);
  return (
    <div className="space-y-3 sm:space-y-4">
      <PrelaunchModeToggle initial={store.prelaunchMode} canEdit={canUpdate} orderingOpen={!isOrderingPaused({ deliveryEnabled: store.deliveryEnabled, paymentMethods: enabledPaymentMethods(store) })} />
      <LaunchTargetForm initial={target.values} version={target.version} canEdit={canUpdate} />
    </div>
  );
}

async function RewardsTab({ canEdit }: { canEdit: boolean }) {
  const { id: _id, updatedAt: _u, updatedById: _b, ...rules } = await getRewardSettings();
  return <RewardSettingsForm initial={rules} canEdit={canEdit} />;
}

async function AnalyticsTab({ canEdit }: { canEdit: boolean }) {
  const s = await getAnalyticsSettings({ fresh: true });
  return (
    <AnalyticsSettingsForm
      canEdit={canEdit}
      version={s.version}
      initial={{
        behavioralRetentionDays: s.behavioralRetentionDays,
        operationalRetentionDays: s.operationalRetentionDays,
        cartAbandonmentHours: s.cartAbandonmentHours,
        sessionIdleMinutes: s.sessionIdleMinutes,
        consentVersion: s.consentVersion,
      }}
    />
  );
}

async function HistoryTab() {
  const rows = await listConfigHistory(undefined, 50);
  return (
    <Panel title="Settings change history">
      <Table minWidth={720}>
        <THead>
          <Th>When</Th>
          <Th>Section</Th>
          <Th>By</Th>
          <Th>Changes</Th>
          <Th>Note</Th>
        </THead>
        <TBody>
          {rows.length === 0 && <TableEmpty colSpan={5} title="No settings changes yet" />}
          {rows.map((r) => {
            const before = (r.oldValues ?? {}) as Record<string, unknown>;
            const after = (r.newValues ?? {}) as Record<string, unknown>;
            const changed = Object.keys(after).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
            return (
              <tr key={r.id}>
                <Td className="whitespace-nowrap text-ink-500">{when(r.createdAt)}</Td>
                <Td className="whitespace-nowrap">{r.section}</Td>
                <Td className="whitespace-nowrap">{r.changedBy}</Td>
                <Td className="text-2xs">
                  {changed.length ? (
                    changed.map((k) => (
                      <div key={k}>
                        <b className="text-ink-800">{k}</b>: {before[k] === undefined ? '—' : show(before[k])} → {show(after[k])}
                      </div>
                    ))
                  ) : (
                    <span className="text-ink-400">No value changes</span>
                  )}
                </Td>
                <Td className="text-2xs text-ink-500">{r.note ?? '—'}</Td>
              </tr>
            );
          })}
        </TBody>
      </Table>
      <p className="border-t border-line-subtle p-3 text-2xs text-ink-400">
        Pre-launch mode, launch-reward rules and analytics settings are also recorded in Audit logs.
      </p>
    </Panel>
  );
}
