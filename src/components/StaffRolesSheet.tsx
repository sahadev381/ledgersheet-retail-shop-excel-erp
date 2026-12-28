import { FormEvent, useEffect, useState } from 'react';
import { KeyRound, Plus, ShieldCheck, Trash2, UserPlus, Users } from 'lucide-react';
import { StaffMember } from '../types/erp';
import {
  createStaff as apiCreateStaff,
  deleteStaff as apiDeleteStaff,
  fetchStaff,
  setMyPin,
  updateStaff as apiUpdateStaff,
} from '../lib/erpService';
import { useLanguage } from '../context/LanguageContext';

// Staff & Roles (Karobar parity UI) backed by the SQLite staff APIs:
// owner creates manager/cashier logins, assigns roles/PINs, removes staff.

interface StaffRolesSheetProps {
  currentUsername: string;
  canManage: boolean;
  onNotify: (msg: string) => void;
}

const ROLE_DESCRIPTIONS: Record<string, { ne: string; en: string }> = {
  owner: { ne: 'सबै पाना, रिपोर्ट, सेटिङ्स र कर्मचारी नियन्त्रण।', en: 'Full access to all sheets, reports, settings, and staff controls.' },
  manager: { ne: 'बिक्री, स्टक, खरिद, खर्च, खाता र रिपोर्ट — कर्मचारी सेटिङ्स बाहेक।', en: 'Sales, stock, purchases, expenses, accounts, and reports — without staff settings.' },
  cashier: { ne: 'काउन्टर दृश्य: POS, बिक्री, अनुमान, ग्राहक, भुक्तानी र डेबुक।', en: 'Billing counter view: Quick POS, Sales, Estimates, Customers, Payments, and Daybook.' },
};

export function StaffRolesSheet({ currentUsername, canManage, onNotify }: StaffRolesSheetProps) {
  const { t } = useLanguage();
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ username: '', password: '', displayName: '', role: 'cashier' as 'manager' | 'cashier', pin: '' });
  const [myPin, setMyPin] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      setStaff(await fetchStaff());
    } catch (e) {
      onNotify(e instanceof Error ? e.message : 'Failed to load staff.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const created = await apiCreateStaff({
        username: form.username.trim(),
        password: form.password,
        displayName: form.displayName.trim() || undefined,
        role: form.role,
        pin: form.pin.trim() || undefined,
      });
      setStaff((prev) => [...prev, created]);
      setForm({ username: '', password: '', displayName: '', role: 'cashier', pin: '' });
      onNotify(t(`कर्मचारी ${created.username} थपियो।`, `Added staff member ${created.username}.`));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add staff member.');
    } finally {
      setSaving(false);
    }
  };

  const handleRoleChange = async (member: StaffMember, role: 'manager' | 'cashier') => {
    try {
      const updated = await apiUpdateStaff(member.userId, { role });
      setStaff((prev) => prev.map((m) => (m.userId === member.userId ? updated : m)));
      onNotify(t(`${member.username} को भूमिका ${role} भयो।`, `Updated ${member.username} to ${role}.`));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update role.');
    }
  };

  const handleDelete = async (member: StaffMember) => {
    if (!window.confirm(t(`${member.username} लाई हटाउने? उहाँको लगइन बन्द हुनेछ।`, `Remove ${member.username}? Their login will be disabled.`))) return;
    try {
      await apiDeleteStaff(member.userId);
      setStaff((prev) => prev.filter((m) => m.userId !== member.userId));
      onNotify(t('कर्मचारी हटाइयो।', 'Staff member removed.'));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to remove staff member.');
    }
  };

  const handleSetMyPin = async () => {
    if (!/^\d{4}$/.test(myPin)) {
      onNotify(t('PIN ठ्याक्कै ४ अंकको हुनुपर्छ।', 'PIN must be exactly 4 digits.'));
      return;
    }
    try {
      await setMyPin(myPin);
      setMyPin('');
      onNotify(t('तपाईंको PIN सेट भयो।', 'Your approval PIN was set.'));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to set PIN.');
    }
  };

  const inputCls = 'w-full px-2.5 py-2 text-xs border border-slate-200 rounded-md focus:border-[#107c41] outline-none bg-white';

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-slate-50 p-4">
      <div className="max-w-5xl mx-auto space-y-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <ShieldCheck className="w-4 h-4 text-[#107c41]" />
            {t('कर्मचारी र भूमिका', 'Staff & Roles')}
          </div>
          <p className="text-[11px] text-slate-500 mt-1">
            {t('दुकान मालिकले लगइन खाता बनाउँछन्; Manager ले दैनिक काम हेर्छ, Cashier ले बिलिङ मात्र।', 'The shop owner creates login accounts; Managers run day-to-day work, Cashiers only bill at the counter.')}
          </p>
          <div className="grid sm:grid-cols-3 gap-2 mt-3">
            {Object.entries(ROLE_DESCRIPTIONS).map(([role, desc]) => (
              <div key={role} className="border border-slate-200 rounded-md p-3">
                <div className="text-xs font-bold text-slate-800 capitalize">{role}</div>
                <div className="text-[11px] text-slate-500 mt-1 leading-relaxed">{t(desc.ne, desc.en)}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="grid lg:grid-cols-[1fr_320px] gap-4 items-start">
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center gap-2 text-xs font-semibold text-slate-800">
              <Users className="w-4 h-4 text-slate-400" />
              {t('कर्मचारी सूची', 'Team Members')} ({staff.length + 1})
            </div>
            {loading ? (
              <div className="p-8 text-center text-xs text-slate-400">{t('लोड हुँदैछ…', 'Loading…')}</div>
            ) : (
              <table className="w-full text-xs">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="text-left px-3 py-2 font-semibold text-slate-600">{t('प्रयोगकर्ता', 'User')}</th>
                    <th className="text-left px-3 py-2 font-semibold text-slate-600">{t('नाम', 'Display name')}</th>
                    <th className="text-left px-3 py-2 font-semibold text-slate-600">{t('भूमिका', 'Role')}</th>
                    <th className="text-left px-3 py-2 font-semibold text-slate-600">PIN</th>
                    {canManage && <th className="text-right px-3 py-2 font-semibold text-slate-600">{t('कार्य', 'Actions')}</th>}
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-t border-slate-100">
                    <td className="px-3 py-2 font-mono">{currentUsername} <span className="text-slate-400">({t('तपाईं', 'you')})</span></td>
                    <td className="px-3 py-2 text-slate-500">—</td>
                    <td className="px-3 py-2"><span className="px-1.5 py-0.5 rounded bg-[#e8f4ed] text-[#0d6835] font-semibold capitalize">owner</span></td>
                    <td className="px-3 py-2 text-slate-400">—</td>
                    {canManage && <td />}
                  </tr>
                  {staff.map((m) => (
                    <tr key={m.userId} className="border-t border-slate-100 hover:bg-slate-50">
                      <td className="px-3 py-2 font-mono">{m.username}</td>
                      <td className="px-3 py-2">{m.displayName}</td>
                      <td className="px-3 py-2">
                        {canManage ? (
                          <select
                            value={m.role === 'manager' ? 'manager' : 'cashier'}
                            onChange={(e) => void handleRoleChange(m, e.target.value as 'manager' | 'cashier')}
                            className="px-1.5 py-1 border border-slate-200 rounded-md bg-white capitalize"
                          >
                            <option value="manager">manager</option>
                            <option value="cashier">cashier</option>
                          </select>
                        ) : (
                          <span className="capitalize">{m.role}</span>
                        )}
                      </td>
                      <td className="px-3 py-2">{m.hasPin ? <span className="text-[#0d6835] font-semibold">{t('सेट छ', 'Set')}</span> : <span className="text-slate-400">—</span>}</td>
                      {canManage && (
                        <td className="px-3 py-2 text-right">
                          <button type="button" onClick={() => void handleDelete(m)} className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-red-600 bg-red-50 hover:bg-red-100 rounded-md">
                            <Trash2 className="w-3 h-3" /> {t('हटाउनुहोस्', 'Remove')}
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                  {staff.length === 0 && !loading && (
                    <tr><td colSpan={5} className="px-3 py-8 text-center text-slate-400">{t('अहिलेसम्म कर्मचारी छैनन्।', 'No staff members yet.')}</td></tr>
                  )}
                </tbody>
              </table>
            )}
          </div>

          <div className="space-y-4">
            {canManage && (
              <form onSubmit={handleCreate} className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                  <UserPlus className="w-4 h-4 text-slate-400" /> {t('नयाँ कर्मचारी थप्नुहोस्', 'Add Staff Member')}
                </div>
                <input required value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder={t('लगइन प्रयोगकर्ता नाम', 'Login username')} className={inputCls} />
                <input value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} placeholder={t('देखिने नाम (ऐच्छिक)', 'Display name (optional)')} className={inputCls} />
                <input required type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder={t('पासवर्ड', 'Password')} className={inputCls} />
                <input inputMode="numeric" maxLength={4} value={form.pin} onChange={(e) => setForm({ ...form, pin: e.target.value.replace(/\D/g, '') })} placeholder={t('४-अंक PIN (ऐच्छिक, अनुमोदनका लागि)', '4-digit PIN (optional, for approvals)')} className={inputCls} />
                <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as 'manager' | 'cashier' })} className={inputCls}>
                  <option value="cashier">Cashier</option>
                  <option value="manager">Manager</option>
                </select>
                <button type="submit" disabled={saving} className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] rounded-md disabled:opacity-60">
                  <Plus className="w-3.5 h-3.5" /> {saving ? t('थप्दैछ…', 'Adding…') : t('कर्मचारी थप्नुहोस्', 'Add Member')}
                </button>
              </form>
            )}

            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <KeyRound className="w-4 h-4 text-slate-400" /> {t('मेरो अनुमोदन PIN', 'My Approval PIN')}
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                {t('POS मा छुट/फिर्ताका लागि Manager PIN चाहिन्छ।', 'POS asks for a manager PIN to approve discounts/returns.')}
              </p>
              <div className="flex gap-1.5">
                <input inputMode="numeric" maxLength={4} value={myPin} onChange={(e) => setMyPin(e.target.value.replace(/\D/g, ''))} placeholder="••••" className={inputCls} />
                <button type="button" onClick={() => void handleSetMyPin()} className="px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-700 rounded-md whitespace-nowrap">
                  {t('सेट गर्नुहोस्', 'Set PIN')}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
