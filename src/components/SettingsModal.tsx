import { useCallback, useEffect, useState } from 'react';
import { X, FileDown, Building2, Landmark, CalendarRange, Store, Users, Printer, Database, PlugZap, History } from 'lucide-react';
import {
  PAN_PATTERN,
  ShopProfile,
  ShopSettingsInput,
  StaffMember,
  StaffRole,
  VAT_RETURN_FREQUENCIES,
  VatReturnFrequency,
} from '../types/erp';
import { createStaff, deleteStaff, fetchStaff } from '../lib/erpService';
import { downloadTemplate } from '../lib/excelIO';
import { apiRequest } from '../lib/api';

interface SettingsModalProps {
  profile: ShopProfile;
  currentRole?: StaffRole;
  onSave: (updates: ShopSettingsInput) => Promise<void>;
  onClose: () => void;
}

function cleanPan(val: string): string {
  return val.replace(/[\s-]/g, '').trim();
}

export function SettingsModal({ profile, currentRole, onSave, onClose }: SettingsModalProps) {
  const isOwner = currentRole === 'owner';
  const canSeeStaff = isOwner || currentRole === 'manager';
  const [shopName, setShopName] = useState(profile.shopName);
  const [pan, setPan] = useState(profile.pan);
  const [vatRegistered, setVatRegistered] = useState(profile.vatRegistered);
  const [address, setAddress] = useState(profile.address);
  const [taxRate, setTaxRate] = useState(String(profile.taxRate));
  const [vatReturnFrequency, setVatReturnFrequency] = useState<VatReturnFrequency>(profile.vatReturnFrequency);
  const [priceIncludesVat, setPriceIncludesVat] = useState(profile.priceIncludesVat);
  const [invoicePrefix, setInvoicePrefix] = useState(profile.invoicePrefix || 'INV');
  const [storeEnabled, setStoreEnabled] = useState(profile.storeEnabled ?? false);
  const [storeSlug, setStoreSlug] = useState(profile.storeSlug ?? '');
  const [shopPhone, setShopPhone] = useState(profile.phone ?? '');
  const [customDomain, setCustomDomain] = useState(profile.customDomain ?? '');
  const [activeTab, setActiveTab] = useState<'general' | 'fiscal' | 'store' | 'staff' | 'printing' | 'integrations' | 'audit' | 'data'>('general');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [staffForm, setStaffForm] = useState({ username: '', password: '', displayName: '', role: 'cashier' as 'manager' | 'cashier', pin: '' });
  const [staffBusy, setStaffBusy] = useState(false);
  const [backups, setBackups] = useState<Array<{ name: string; size: number; modifiedAt: string }>>([]);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupMessage, setBackupMessage] = useState('');
  const [auditLogs, setAuditLogs] = useState<Array<{ id: string; action: string; summary: string; refNo: string; actorRole: string; date: string; reversible: boolean; revertedAt: string }>>([]);
  const [voucherSearch, setVoucherSearch] = useState('');
  const [reconcileResult, setReconcileResult] = useState<any>(null);
  const [integration, setIntegration] = useState({
    ekmessageApiKey: '', ekmessageSenderId: '', ekmessageWhatsapp: false,
    emailProvider: 'none', smtpHost: '', smtpPort: '587', smtpUsername: '', smtpPassword: '', smtpFromName: '', smtpFromEmail: '',
    webhookUrl: '', webhookSecret: '', apiPublicEnabled: false, apiPublicToken: '',
  });

  const loadStaff = useCallback(async () => {
    if (!canSeeStaff) return;
    try {
      setStaff(await fetchStaff());
    } catch (err) {
      setError(err instanceof Error ? `Staff list failed: ${err.message}` : 'Staff list failed. Staff changes are disabled until retry.');
    }
  }, [canSeeStaff]);

  useEffect(() => {
    void loadStaff();
  }, [loadStaff]);

  useEffect(() => {
    if (activeTab === 'audit') {
      void apiRequest<typeof auditLogs>('/audit-log')
        .then(setAuditLogs)
        .catch((err) => setError(err instanceof Error ? `Audit log failed: ${err.message}` : 'Audit log failed.'));
      return;
    }
    if (activeTab !== 'data') {
      if (activeTab === 'integrations') {
        void apiRequest<typeof integration>('/integrations')
          .then((r) => setIntegration({
            ekmessageApiKey: r.ekmessageApiKey ?? '', ekmessageSenderId: r.ekmessageSenderId ?? '', ekmessageWhatsapp: Boolean(r.ekmessageWhatsapp),
            emailProvider: r.emailProvider ?? 'none', smtpHost: r.smtpHost ?? '', smtpPort: String(r.smtpPort ?? 587), smtpUsername: r.smtpUsername ?? '', smtpPassword: r.smtpPassword ?? '', smtpFromName: r.smtpFromName ?? '', smtpFromEmail: r.smtpFromEmail ?? '',
            webhookUrl: r.webhookUrl ?? '', webhookSecret: r.webhookSecret ?? '', apiPublicEnabled: Boolean(r.apiPublicEnabled), apiPublicToken: r.apiPublicToken ?? '',
          }))
          .catch(() => setError('Could not load integrations.'));
      }
      return;
    }
    void apiRequest<{ backups: Array<{ name: string; size: number; modifiedAt: string }> }>('/admin/db/backups')
      .then((r) => setBackups(r.backups))
      .catch((err) => setError(err instanceof Error ? `Backup list failed: ${err.message}` : 'Backup list failed.'));
  }, [activeTab]);

  const handleAddStaff = async () => {
    setStaffBusy(true);
    setError('');
    try {
      const created = await createStaff({
        username: staffForm.username.trim(),
        password: staffForm.password,
        displayName: staffForm.displayName.trim() || undefined,
        role: staffForm.role,
        pin: staffForm.pin.trim() || undefined,
      });
      setStaff((prev) => [...prev, created]);
      setStaffForm({ username: '', password: '', displayName: '', role: 'cashier', pin: '' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add staff member.');
    } finally {
      setStaffBusy(false);
    }
  };

  const handleDeleteStaff = async (member: StaffMember) => {
    setStaffBusy(true);
    setError('');
    try {
      await deleteStaff(member.userId);
      setStaff((prev) => prev.filter((m) => m.userId !== member.userId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove staff member.');
    } finally {
      setStaffBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const normalizedPan = cleanPan(pan);
    if (normalizedPan && !PAN_PATTERN.test(normalizedPan)) {
      setError('PAN must be exactly 9 digits (leave blank if not registered).');
      return;
    }
    setSaving(true);
    try {
      if (activeTab === 'integrations') {
        await apiRequest('/integrations', {
          method: 'PUT',
          body: {
            ekmessageApiKey: integration.ekmessageApiKey,
            ekmessageSenderId: integration.ekmessageSenderId,
            ekmessageWhatsapp: integration.ekmessageWhatsapp,
            emailProvider: integration.emailProvider,
            smtpHost: integration.smtpHost,
            smtpPort: Number(integration.smtpPort) || 587,
            smtpUsername: integration.smtpUsername,
            smtpPassword: integration.smtpPassword,
            smtpFromName: integration.smtpFromName,
            smtpFromEmail: integration.smtpFromEmail,
            webhookUrl: integration.webhookUrl,
            webhookSecret: integration.webhookSecret,
            apiPublicEnabled: integration.apiPublicEnabled,
            apiPublicToken: integration.apiPublicToken,
          },
        });
        onClose();
        return;
      }

      await onSave({
        shopName: shopName.trim() || 'My Retail Shop',
        currency: 'NPR',
        taxRate: Math.max(0, Math.min(50, Number(taxRate) || 0)),
        pan: normalizedPan,
        vatRegistered,
        address: address.trim(),
        vatReturnFrequency,
        priceIncludesVat,
        invoicePrefix: invoicePrefix.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) || 'INV',
        storeEnabled,
        storeSlug: storeSlug.trim().toLowerCase(),
        phone: shopPhone.trim(),
        customDomain: customDomain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, ''),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-2 sm:p-4 overflow-auto">
      <div className="ls-modal-safe bg-white border border-slate-200 rounded-lg w-full max-w-5xl overflow-hidden shadow-xl max-h-[94dvh] flex flex-col">
        <div className="px-4 sm:px-5 py-3 sm:py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Settings &amp; Configuration</h2>
            <p className="text-[11px] text-slate-500 mt-0.5">Fiscal year auto works even before manual setup.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close settings" className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md">
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col sm:flex-row overflow-hidden text-xs">
          <aside className="no-print sm:w-52 shrink-0 border-b sm:border-b-0 sm:border-r border-slate-200 bg-slate-50/70 p-2 sm:p-3 overflow-x-auto sm:overflow-y-auto">
            <nav className="flex sm:flex-col gap-1 min-w-max sm:min-w-0" aria-label="Settings sections">
              {([
                ['general', Building2, 'General'],
                ['fiscal', CalendarRange, 'Fiscal & VAT'],
                ['store', Store, 'Store & Domains'],
                ['staff', Users, 'Staff & Roles'],
                ['printing', Printer, 'Invoice & Print'],
                ['integrations', PlugZap, 'Integrations'],
                ['audit', History, 'Audit & Activity'],
                ['data', Database, 'Data & Backup'],
              ] as const).map(([id, Icon, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`w-auto sm:w-full px-3 py-2 rounded-md flex items-center gap-2 text-left font-medium whitespace-nowrap ${activeTab === id ? 'bg-[#e8f4ed] text-[#0d6835]' : 'text-slate-600 hover:bg-slate-100'}`}
                >
                  <Icon className="w-3.5 h-3.5" /> {label}
                </button>
              ))}
            </nav>
          </aside>
          <div className="flex-1 min-h-0 overflow-auto p-4 sm:p-5 space-y-4">
          {(activeTab === 'general' || activeTab === 'printing') && (
          <div>
            <label className="block font-medium text-slate-700 mb-1">Shop Name</label>
            <input
              type="text"
              required
              maxLength={100}
              value={shopName}
              onChange={(e) => setShopName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
            />
          </div>
          )}
 
          {(activeTab === 'general' || activeTab === 'printing') && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">PAN Number (9 digits)</label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={15}
                placeholder="301234567"
                value={pan}
                onChange={(e) => setPan(e.target.value)}
                className="w-full px-3 py-2 font-mono text-sm border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
              />
              <p className="text-[10.5px] text-slate-500 mt-1">Optional. Spaces and dashes are ignored.</p>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Invoice Number Prefix</label>
              <input
                type="text"
                maxLength={10}
                placeholder="INV"
                value={invoicePrefix}
                onChange={(e) => setInvoicePrefix(e.target.value.toUpperCase())}
                className="w-full px-3 py-2 font-mono text-sm border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
              />
              <p className="text-[10.5px] text-slate-500 mt-1">
                Auto numbers look like <span className="font-mono">{(invoicePrefix || 'INV').replace(/[^A-Z0-9]/g, '') || 'INV'}-2083-0001</span>
              </p>
            </div>
          </div>
          )}

          {(activeTab === 'general' || activeTab === 'store') && (
          <>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Shop Phone / WhatsApp</label>
              <input
                type="tel"
                maxLength={40}
                placeholder="+977 98XXXXXXXX"
                value={shopPhone}
                onChange={(e) => setShopPhone(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
              />
              <p className="text-[10.5px] text-slate-500 mt-1">Web shop checkout WhatsApp button yei number ma jancha.</p>
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Shop Address</label>
            <input
              type="text"
              maxLength={160}
              placeholder="New Road, Kathmandu, Nepal"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
            />
          </div>
          </>
          )}

          {activeTab === 'fiscal' && (
            <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <span>
                  <span className="block font-semibold text-slate-800">Nepal Fiscal Year</span>
                  <span className="block text-[11px] text-slate-500 mt-0.5">Default: Shrawan–Ashad · no setup required.</span>
                </span>
                <span className="px-2 py-1 rounded-md bg-white border border-slate-200 font-mono text-slate-700">Auto</span>
              </div>
              <p className="text-[11.5px] text-slate-600">Document numbers are auto-numbered per FY (INV-2083-0001). Reports also use current/previous FY automatically.</p>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <div className="bg-white border border-slate-200 rounded-md px-3 py-2">
                  <p className="text-[10px] text-slate-500">Start month</p>
                  <p className="font-semibold text-slate-800">Shrawan (BS 4)</p>
                </div>
                <div className="bg-white border border-slate-200 rounded-md px-3 py-2">
                  <p className="text-[10px] text-slate-500">End month</p>
                  <p className="font-semibold text-slate-800">Ashad (BS 3)</p>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'printing' && (
            <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5 space-y-3">
              <p className="font-semibold text-slate-800">Invoice &amp; Print</p>
              <p className="text-[11px] text-slate-500">Bill number prefix is configured in this tab. Thermal/PDF print templates are managed in Bill Designer.</p>
              <div className="grid grid-cols-2 gap-2">
                <div className="bg-white border border-slate-200 rounded-md px-3 py-2"><p className="text-[10px] text-slate-500">Default print size</p><p className="font-semibold text-slate-800">A4 / POS 80mm</p></div>
                <div className="bg-white border border-slate-200 rounded-md px-3 py-2"><p className="text-[10px] text-slate-500">Template</p><p className="font-semibold text-slate-800">Bill Designer</p></div>
              </div>
            </div>
          )}

          {activeTab === 'fiscal' && (
          <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5 space-y-3">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={vatRegistered}
                onChange={(e) => setVatRegistered(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-[#107c41]"
              />
              <span>
                <span className="block font-semibold text-slate-800">VAT Registered Shop</span>
                <span className="block text-[11px] text-slate-500 mt-0.5">
                  Enable if your shop is registered for VAT in Nepal. Leave off for PAN-only shops (no VAT is charged on
                  invoices).
                </span>
              </span>
            </label>

            {vatRegistered && (
              <>
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Default VAT Rate (%)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max="50"
                      value={taxRate}
                      onChange={(e) => setTaxRate(e.target.value)}
                      className="w-full px-3 py-2 font-mono text-sm tabular-nums border border-slate-200 rounded-md focus:border-[#107c41] outline-none bg-white"
                    />
                    <p className="text-[10.5px] text-slate-500 mt-1">Standard Nepal VAT rate is 13%.</p>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">VAT Return Frequency</label>
                    <select
                      value={vatReturnFrequency}
                      onChange={(e) => setVatReturnFrequency(e.target.value as VatReturnFrequency)}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md focus:border-[#107c41] outline-none bg-white"
                    >
                      {VAT_RETURN_FREQUENCIES.map((f) => (
                        <option key={f.value} value={f.value}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <label className="flex items-start gap-2.5 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={priceIncludesVat}
                    onChange={(e) => setPriceIncludesVat(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-[#107c41]"
                  />
                  <span>
                    <span className="block font-medium text-slate-800">Selling prices include VAT (MRP inclusive)</span>
                    <span className="block text-[11px] text-slate-500 mt-0.5">
                      When enabled, VAT is extracted from the selling price instead of added on top.
                    </span>
                  </span>
                </label>
              </>
            )}
          </div>
          )}

          {activeTab === 'store' && (
          <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={storeEnabled}
                onChange={(e) => setStoreEnabled(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-[#107c41]"
              />
              <span>
                <span className="block font-semibold text-slate-800">Online Storefront</span>
                <span className="block text-[11px] text-slate-500 mt-0.5">
                  Customers can browse products and place COD orders at <span className="font-mono">/shop?shop=&lt;your link name&gt;</span> without a
                  LedgerSheet login. Orders appear in the Online Orders sheet; confirming one creates the sale and deducts stock.
                </span>
              </span>
            </label>
            <div className="pt-1">
              <label className="block font-medium text-slate-700 mb-1">Store Link Name (custom slug)</label>
              <div className="flex items-center gap-1">
                <span className="font-mono text-slate-400">/shop?shop=</span>
                <input
                  type="text"
                  maxLength={30}
                  placeholder="my-shop (blank = use username)"
                  value={storeSlug}
                  onChange={(e) => setStoreSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                  className="flex-1 px-3 py-2 text-sm font-mono border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              <p className="text-[10.5px] text-slate-500 mt-1">3–30 characters: lowercase letters, numbers, dashes. Unique across shops.</p>
            </div>
            <div className="pt-3 mt-3 border-t border-slate-200">
              <label className="block font-medium text-slate-700 mb-1">Custom Store Domain</label>
              <input
                type="text"
                maxLength={120}
                placeholder="store.example.com"
                value={customDomain}
                onChange={(e) => setCustomDomain(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
              />
              <p className="text-[10.5px] text-slate-500 mt-1">DNS: CNAME this domain to the LedgerSheet deployment domain, then SSL will be issued by the host.</p>
            </div>
          </div>
          )}

          {activeTab === 'staff' && canSeeStaff && (
            <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
              <p className="font-semibold text-slate-800">Staff Accounts</p>
              <p className="text-[11px] text-slate-500">
                Manager: day-to-day sabai (tax settings ra billing owner matra) · Cashier: POS/sales matra, cost/margin dekhdaina.
              </p>
              {staff.length === 0 ? (
                <p className="text-[11px] text-slate-500">No staff accounts yet.</p>
              ) : (
                <ul className="space-y-1.5">
                  {staff.map((m) => (
                    <li key={m.userId} className="flex items-center gap-2 bg-white border border-slate-200 rounded-md px-2.5 py-1.5">
                      <span className="font-medium text-slate-800">{m.displayName}</span>
                      <span className="text-slate-400">@{m.username}</span>
                      <span className="ml-auto capitalize text-slate-600">{m.role}</span>
                      {m.hasPin && <span className="text-[10px] text-slate-400">PIN set</span>}
                      {isOwner && (
                        <button
                          type="button"
                          disabled={staffBusy}
                          onClick={() => void handleDeleteStaff(m)}
                          className="text-[11px] font-medium text-red-600 hover:text-red-700 disabled:opacity-60"
                        >
                          Remove
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {isOwner && (
                <div className="bg-white border border-slate-200 rounded-md p-2.5 space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <input value={staffForm.username} onChange={(e) => setStaffForm({ ...staffForm, username: e.target.value })} placeholder="Staff username *" className="px-2.5 py-1.5 text-sm border border-slate-200 rounded-md outline-none focus:border-[#107c41]" />
                    <input type="password" value={staffForm.password} onChange={(e) => setStaffForm({ ...staffForm, password: e.target.value })} placeholder="Password *" className="px-2.5 py-1.5 text-sm border border-slate-200 rounded-md outline-none focus:border-[#107c41]" />
                    <input value={staffForm.displayName} onChange={(e) => setStaffForm({ ...staffForm, displayName: e.target.value })} placeholder="Display name (optional)" className="px-2.5 py-1.5 text-sm border border-slate-200 rounded-md outline-none focus:border-[#107c41]" />
                    <input value={staffForm.pin} onChange={(e) => setStaffForm({ ...staffForm, pin: e.target.value.replace(/\D/g, '').slice(0, 4) })} placeholder="4-digit PIN (manager approval)" inputMode="numeric" maxLength={4} className="px-2.5 py-1.5 text-sm border border-slate-200 rounded-md outline-none focus:border-[#107c41]" />
                  </div>
                  <div className="flex items-center gap-2">
                    <select value={staffForm.role} onChange={(e) => setStaffForm({ ...staffForm, role: e.target.value as 'manager' | 'cashier' })} className="px-2.5 py-1.5 text-sm border border-slate-200 rounded-md outline-none focus:border-[#107c41] bg-white">
                      <option value="cashier">Cashier</option>
                      <option value="manager">Manager</option>
                    </select>
                    <button
                      type="button"
                      disabled={staffBusy || !staffForm.username.trim() || staffForm.password.length < 6}
                      onClick={() => void handleAddStaff()}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md"
                    >
                      {staffBusy ? 'Adding…' : 'Add Staff'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'audit' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div><p className="font-semibold text-slate-800">Activity &amp; Delete Log</p><p className="text-[11.5px] text-slate-500 mt-0.5">Every reversible delete/change has actor, time, before/after snapshot.</p></div>
                <button type="button" onClick={() => void apiRequest<typeof auditLogs>('/audit-log').then(setAuditLogs)} className="px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-md">Refresh</button>
              </div>
              <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                <p className="font-semibold text-slate-800">Voucher / Bill Reconciliation</p>
                <p className="text-[11px] text-slate-500 mt-0.5">Invoice, PO, receipt/payment reference या voucher number बाट सबै हिसाब खोज्नुहोस्।</p>
                <div className="mt-2 flex gap-2">
                  <input value={voucherSearch} onChange={(e) => setVoucherSearch(e.target.value)} placeholder="e.g. INV130 / PUR28 / REC20" className="flex-1 px-3 py-2 border border-slate-200 rounded-md font-mono text-xs" />
                  <button type="button" onClick={async () => { if(!voucherSearch.trim()) return; try { setReconcileResult(await apiRequest(`/accounting/reconcile/voucher?voucher=${encodeURIComponent(voucherSearch.trim())}`)); } catch(e){ setError(e instanceof Error?e.message:'Reconcile search failed'); } }} className="px-3 py-2 text-xs font-semibold text-white bg-[#107c41] rounded-md">Search</button>
                </div>
                {reconcileResult && <div className="mt-3 text-[11.5px] text-slate-600"><b>{reconcileResult.matchCount}</b> matches · Sales {reconcileResult.sales?.length ?? 0} · Purchases {reconcileResult.purchases?.length ?? 0} · Payments {reconcileResult.payments?.length ?? 0} · Journals {reconcileResult.journals?.length ?? 0}</div>}
              </div>

              {auditLogs.length === 0 ? <div className="rounded-md border border-slate-200 bg-slate-50 p-5 text-xs text-slate-500">No audit events yet.</div> : (
                <div className="rounded-md border border-slate-200 overflow-hidden">
                  {auditLogs.slice(0,100).map((log) => (
                    <div key={log.id} className="flex flex-wrap items-center gap-2 px-3 py-2 border-b last:border-b-0 border-slate-100 bg-white">
                      <span className="font-mono text-[10.5px] text-slate-400">{log.date}</span>
                      <span className="text-xs font-semibold text-slate-800">{log.action}</span>
                      <span className="min-w-0 flex-1 text-xs text-slate-600 truncate">{log.summary}</span>
                      {log.reversible && !log.revertedAt ? (
                        <button type="button" onClick={async () => { if(!window.confirm('Revert this action?')) return; try{await apiRequest(`/audit-log/${encodeURIComponent(log.id)}/revert`,{method:'POST',body:{}}); window.location.reload();}catch(e){setError(e instanceof Error?e.message:'Revert failed');}}} className="px-2 py-1 text-[11px] font-semibold text-[#107c41] border border-slate-200 rounded-md">Revert</button>
                      ) : log.revertedAt ? <span className="text-[10.5px] text-slate-400">Reverted</span> : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === 'integrations' && (
            <div className="space-y-4">
              <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5 space-y-3">
                <div className="flex items-center justify-between"><p className="font-semibold text-slate-800">EK Message — SMS / WhatsApp</p><span className="text-[10px] px-2 py-1 rounded bg-white border border-slate-200">Nepal</span></div>
                <p className="text-[11px] text-slate-500">Provider: EK Message. SMS and WhatsApp verification use X-API-Key with EkMessage scopes.</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div><label className="block font-medium mb-1">API Key</label><input type="password" value={integration.ekmessageApiKey} onChange={(e) => setIntegration({ ...integration, ekmessageApiKey: e.target.value })} placeholder="eksms_••••••••" className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono text-sm" /></div>
                  <div><label className="block font-medium mb-1">Sender ID</label><input value={integration.ekmessageSenderId} onChange={(e) => setIntegration({ ...integration, ekmessageSenderId: e.target.value.toUpperCase().slice(0,11) })} placeholder="YOURSHOP" className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono text-sm" /></div>
                </div>
                <label className="flex items-center gap-2"><input type="checkbox" checked={integration.ekmessageWhatsapp} onChange={(e) => setIntegration({ ...integration, ekmessageWhatsapp: e.target.checked })} /> Enable WhatsApp verification fallback</label>
              </div>

              <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5 space-y-3">
                <p className="font-semibold text-slate-800">Email / SMTP</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div><label className="block font-medium mb-1">Provider</label><select value={integration.emailProvider} onChange={(e) => setIntegration({ ...integration, emailProvider: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-md"><option value="none">Disabled</option><option value="smtp">SMTP</option><option value="mailtrap">Mailtrap</option><option value="ses">Amazon SES</option></select></div>
                  <div><label className="block font-medium mb-1">SMTP Host</label><input value={integration.smtpHost} onChange={(e) => setIntegration({ ...integration, smtpHost: e.target.value })} placeholder="smtp.example.com" className="w-full px-3 py-2 border border-slate-200 rounded-md" /></div>
                  <div><label className="block font-medium mb-1">SMTP Port</label><input type="number" value={integration.smtpPort} onChange={(e) => setIntegration({ ...integration, smtpPort: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-md" /></div>
                  <div><label className="block font-medium mb-1">SMTP Username</label><input value={integration.smtpUsername} onChange={(e) => setIntegration({ ...integration, smtpUsername: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-md" /></div>
                  <div><label className="block font-medium mb-1">SMTP Password</label><input type="password" value={integration.smtpPassword} onChange={(e) => setIntegration({ ...integration, smtpPassword: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-md" /></div>
                  <div><label className="block font-medium mb-1">From Name</label><input value={integration.smtpFromName} onChange={(e) => setIntegration({ ...integration, smtpFromName: e.target.value })} placeholder="Shrestha Mobile" className="w-full px-3 py-2 border border-slate-200 rounded-md" /></div>
                  <div><label className="block font-medium mb-1">From Email</label><input type="email" value={integration.smtpFromEmail} onChange={(e) => setIntegration({ ...integration, smtpFromEmail: e.target.value })} placeholder="billing@example.com" className="w-full px-3 py-2 border border-slate-200 rounded-md" /></div>
                </div>
              </div>

              <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5 space-y-3">
                <p className="font-semibold text-slate-800">Webhooks &amp; Public API</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div><label className="block font-medium mb-1">Webhook URL</label><input value={integration.webhookUrl} onChange={(e) => setIntegration({ ...integration, webhookUrl: e.target.value })} placeholder="https://example.com/webhook" className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono text-xs" /></div>
                  <div><label className="block font-medium mb-1">Webhook Secret</label><input type="password" value={integration.webhookSecret} onChange={(e) => setIntegration({ ...integration, webhookSecret: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-md" /></div>
                </div>
                <label className="flex items-center gap-2"><input type="checkbox" checked={integration.apiPublicEnabled} onChange={(e) => setIntegration({ ...integration, apiPublicEnabled: e.target.checked })} /> Enable public API key access</label>
                <div><label className="block font-medium mb-1">Public API Token</label><input type="password" value={integration.apiPublicToken} onChange={(e) => setIntegration({ ...integration, apiPublicToken: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono text-xs" /></div>
              </div>
            </div>
          )}

          {activeTab === 'data' && (
          <div className="pt-3 border-t border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="font-medium text-slate-700">Database Backup &amp; Restore</p>
                <p className="text-[10.5px] text-slate-500 mt-0.5">Daily snapshots are kept; restore requires a service restart.</p>
              </div>
              <button
                type="button"
                disabled={backupBusy}
                onClick={async () => {
                  setBackupBusy(true);
                  setBackupMessage('Creating backup…');
                  try {
                    const r = await apiRequest<{ ok: boolean; file: string; size: number }>('/admin/db/backup', { method: 'POST', body: {} });
                    setBackupMessage(`Backup created: ${r.file}`);
                    const list = await apiRequest<{ backups: Array<{ name: string; size: number; modifiedAt: string }> }>('/admin/db/backups');
                    setBackups(list.backups);
                  } catch (err) {
                    setBackupMessage(err instanceof Error ? err.message : 'Backup failed');
                  } finally { setBackupBusy(false); }
                }}
                className="px-3 py-2 text-xs font-semibold text-white bg-[#107c41] rounded-md disabled:opacity-60"
              >
                {backupBusy ? 'Working…' : 'Backup Now'}
              </button>
            </div>
            {backups.length > 0 && (
              <div className="rounded-md border border-slate-200 overflow-hidden">
                {backups.slice(0, 8).map((b) => (
                  <div key={b.name} className="flex items-center gap-2 px-3 py-2 border-b last:border-b-0 border-slate-100 bg-white">
                    <span className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-slate-700">{b.name}</span>
                    <span className="text-[10px] text-slate-400">{Math.max(1, Math.round(b.size / 1024))} KB</span>
                    <a href={`/api/admin/db/backup/${encodeURIComponent(b.name)}`} className="text-[11px] font-semibold text-[#107c41]">Download</a>
                  </div>
                ))}
              </div>
            )}
            <label className="block rounded-md border border-dashed border-slate-300 bg-slate-50 px-3 py-2.5 cursor-pointer">
              <span className="block font-medium text-slate-700">Restore from LedgerSheet SQLite backup</span>
              <input
                type="file"
                accept=".db,application/vnd.sqlite3,application/octet-stream"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  if (!window.confirm(`Restore ${file.name}? A safety backup will be kept before restart.`)) return;
                  setBackupBusy(true);
                  setBackupMessage('Validating and staging restore…');
                  try {
                    const body = await file.arrayBuffer();
                    const res = await fetch('/api/admin/db/restore', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream' }, body });
                    const data = await res.json().catch(() => null) as { error?: string } | null;
                    if (!res.ok) throw new Error(data?.error || `Restore failed (${res.status})`);
                    setBackupMessage('Restore staged. Restarting service…');
                    window.setTimeout(() => window.location.reload(), 1800);
                  } catch (err) {
                    setBackupMessage(err instanceof Error ? err.message : 'Restore failed');
                  } finally { setBackupBusy(false); }
                }}
                className="mt-1 block w-full text-[11px]"
              />
            </label>
            {backupMessage && <p className="text-[11px] text-slate-600 bg-white border border-slate-200 rounded-md px-3 py-2">{backupMessage}</p>}
            <p className="font-medium text-slate-700 mb-2 pt-2">Excel Import Templates</p>
            <div className="grid grid-cols-3 gap-2">
              {(['inventory', 'sales', 'expenses'] as const).map((tpl) => (
                <button
                  key={tpl}
                  type="button"
                  onClick={() => downloadTemplate(tpl)}
                  className="inline-flex items-center justify-center gap-1 px-2.5 py-2 font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100 rounded-md transition-colors capitalize"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  <span>{tpl}</span>
                </button>
              ))}
            </div>
          </div>
          )}

          {error && (
            <p className="text-[11.5px] text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">{error}</p>
          )}

          <div className="pt-2 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 font-medium text-slate-700 hover:bg-slate-100 rounded-md transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md transition-colors"
            >
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
          </div>
        </form>
      </div>
    </div>
  );
}
