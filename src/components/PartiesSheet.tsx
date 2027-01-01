import { useMemo, useState } from 'react';
import { Plus, Search, Download, X, BookOpen, Pencil } from 'lucide-react';
import { CurrencyCode, Customer, PAN_PATTERN, Purchase, Sale, Supplier, formatMoney } from '../types/erp';
import { CustomerInput, SupplierInput } from '../lib/erpService';
import { exportSheetFile } from '../lib/excelIO';
import { ActiveCellInfo, GridColumn, SpreadsheetGrid } from './SpreadsheetGrid';
import { PartyLedgerModal } from './PartyLedgerModal';

interface CustomersSheetProps {
  currency: CurrencyCode;
  customers: Customer[];
  sales?: Sale[];
  shopName?: string;
  onAdd: (input: CustomerInput) => Promise<void>;
  onUpdate: (id: string, patch: Partial<CustomerInput>) => Promise<void>;
  onDelete: (c: Customer) => Promise<void>;
  onActiveCellChange: (info: ActiveCellInfo | null) => void;
}

export function CustomersSheet({
  currency,
  customers,
  sales = [],
  shopName = 'My Shop',
  onAdd,
  onUpdate,
  onDelete,
  onActiveCellChange,
}: CustomersSheetProps) {
  const [ledgerParty, setLedgerParty] = useState<Customer | null>(null);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [editForm, setEditForm] = useState<CustomerInput>({ name: '', phone: '', email: '', pan: '', address: '', isVatRegistered: false, balanceDue: 0, notes: '' });
  const [editError, setEditError] = useState('');
  const [editSaving, setEditSaving] = useState(false);

  const openEditCustomer = (c: Customer) => {
    setEditingCustomer(c);
    setEditError('');
    setEditForm({
      name: c.name, phone: c.phone, email: c.email, pan: c.pan, address: c.address,
      isVatRegistered: c.isVatRegistered, balanceDue: c.balanceDue, notes: c.notes,
    });
  };

  const submitEditCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCustomer) return;
    setEditError('');
    const pan = editForm.pan.replace(/[\s-]/g, '').trim();
    if (pan && !PAN_PATTERN.test(pan)) {
      setEditError('Customer PAN must be exactly 9 digits.');
      return;
    }
    setEditSaving(true);
    try {
      await onUpdate(editingCustomer.id, { ...editForm, pan, address: editForm.address.trim() });
      setEditingCustomer(null);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Could not save customer.');
    } finally {
      setEditSaving(false);
    }
  };
  const [search, setSearch] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState<CustomerInput>({
    name: '',
    phone: '',
    email: '',
    pan: '',
    address: '',
    isVatRegistered: false,
    balanceDue: 0,
    notes: '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter(
      (c) =>
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.pan.toLowerCase().includes(q)
    );
  }, [customers, search]);

  const columns: GridColumn<Customer>[] = useMemo(
    () => [
      { key: 'name', header: 'Customer Name', getValue: (r) => r.name, summary: (rows) => `${rows.length} customers` },
      { key: 'phone', header: 'Phone', mono: true, getValue: (r) => r.phone },
      { key: 'email', header: 'Email', getValue: (r) => r.email },
      { key: 'pan', header: 'PAN', mono: true, getValue: (r) => r.pan },
      { key: 'address', header: 'Address', getValue: (r) => r.address },
      {
        key: 'isVatRegistered',
        header: 'VAT',
        align: 'center',
        getValue: (r) => (r.isVatRegistered ? 'VAT Registered' : '—'),
        format: (v) => {
          const s = String(v);
          return s === '—' ? (
            <span className="text-slate-400">—</span>
          ) : (
            <span className="text-[10.5px] font-medium text-emerald-700 whitespace-nowrap">{s}</span>
          );
        },
      },
      {
        key: 'balanceDue',
        header: 'Balance Due',
        mono: true,
        align: 'right',
        
        type: 'number',
        getValue: (r) => r.balanceDue,
        format: (v) => (
          <span className={Number(v) > 0 ? 'text-amber-700 font-semibold' : 'text-slate-700'}>
            {formatMoney(Number(v), currency)}
          </span>
        ),
        summary: (rows) => formatMoney(rows.reduce((a, r) => a + r.balanceDue, 0), currency),
      },
      { key: 'notes', header: 'Notes', getValue: (r) => r.notes },
      {
        key: 'ledger',
        header: 'Ledger',
        align: 'center',
        getValue: (r) => r.id,
        format: (_v, row) => (
          <button type="button" title="Party ledger + WhatsApp reminder" onClick={() => setLedgerParty(row)} className="inline-flex items-center justify-center w-7 h-7 rounded-md text-slate-500 hover:text-[#107c41] hover:bg-slate-100">
            <BookOpen className="w-4 h-4" />
          </button>
        ),
      },
      {
        key: 'edit',
        header: 'Edit',
        align: 'center',
        getValue: (r) => r.id,
        format: (_v, row) => (
          <button type="button" title="Edit customer" onClick={() => openEditCustomer(row)} className="inline-flex items-center justify-center w-7 h-7 rounded-md text-slate-500 hover:text-[#107c41] hover:bg-slate-100">
            <Pencil className="w-4 h-4" />
          </button>
        ),
      },
    ],
    [currency]
  );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const pan = form.pan.replace(/[\s-]/g, '').trim();
    if (pan && !PAN_PATTERN.test(pan)) {
      setError('Customer PAN must be exactly 9 digits.');
      return;
    }
    setSaving(true);
    try {
      await onAdd({ ...form, pan, address: form.address.trim() });
      setForm({ name: '', phone: '', email: '', pan: '', address: '', isVatRegistered: false, balanceDue: 0, notes: '' });
      setShowAdd(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add customer.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-white ls-scrollbar-safe">
      <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search customer, phone, email, PAN..."
            className="pl-8 pr-3 py-1.5 w-60 text-xs bg-white border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
          />
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              exportSheetFile(
                'Customers',
                ['Customer Name', 'Phone', 'Email', 'PAN', 'Address', 'VAT Registered', 'Balance Due', 'Notes'],
                filtered.map((c) => [c.name, c.phone, c.email, c.pan, c.address, c.isVatRegistered ? 'Yes' : 'No', c.balanceDue, c.notes]),
                'xlsx'
              )
            }
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md"
          >
            <Download className="w-3.5 h-3.5" />
            Excel
          </button>
          <button
            type="button"
            onClick={() => {
              setError('');
              setShowAdd(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] rounded-md"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Customer
          </button>
        </div>
      </div>

      <SpreadsheetGrid
        rows={filtered}
        columns={columns}
        onDeleteRow={(row) => {
          onDelete(row);
        }}
        onActiveCellChange={onActiveCellChange}
        emptyTitle="No customers saved yet"
        emptyDescription="Keep a private ledger of repeat buyers, contact details, and open store credit balances."
        emptyAction={
          <button
            type="button"
            onClick={() => setShowAdd(true)}
            className="px-4 py-2 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] rounded-md"
          >
            Add First Customer
          </button>
        }
      />

      {ledgerParty && (
        <PartyLedgerModal
          party={ledgerParty}
          kind="customer"
          currency={currency}
          shopName={shopName}
          sales={sales}
          balance={ledgerParty.balanceDue}
          onClose={() => setLedgerParty(null)}
        />
      )}

      {editingCustomer && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-md shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Edit Customer</h2>
              <button type="button" onClick={() => setEditingCustomer(null)} className="p-1 text-slate-400 hover:text-slate-700" aria-label="Close"><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={submitEditCustomer} className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Full Name</label>
                <input required maxLength={100} value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Phone</label>
                  <input maxLength={30} value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} className="w-full px-3 py-2 font-mono border border-slate-200 rounded-md focus:border-[#107c41] outline-none" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Balance Due</label>
                  <input type="number" step="any" min="0" value={editForm.balanceDue} onChange={(e) => setEditForm({ ...editForm, balanceDue: Number(e.target.value) })} className="w-full px-3 py-2 font-mono tabular-nums border border-slate-200 rounded-md focus:border-[#107c41] outline-none" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Email</label>
                  <input maxLength={120} value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">PAN (9 digits)</label>
                  <input maxLength={15} inputMode="numeric" value={editForm.pan} onChange={(e) => setEditForm({ ...editForm, pan: e.target.value })} className="w-full px-3 py-2 font-mono border border-slate-200 rounded-md focus:border-[#107c41] outline-none" />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Address</label>
                <input maxLength={160} value={editForm.address} onChange={(e) => setEditForm({ ...editForm, address: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none" />
              </div>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={editForm.isVatRegistered} onChange={(e) => setEditForm({ ...editForm, isVatRegistered: e.target.checked })} className="accent-[#107c41]" />
                VAT Registered
              </label>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Notes</label>
                <input maxLength={200} value={editForm.notes} onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none" />
              </div>
              {editError && <p className="text-[11.5px] text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">{editError}</p>}
              <div className="flex items-center justify-end gap-2 pt-1">
                <button type="button" onClick={() => setEditingCustomer(null)} className="px-4 py-2 font-medium text-slate-700 hover:bg-slate-100 rounded-md">Cancel</button>
                <button type="submit" disabled={editSaving} className="px-4 py-2 font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md">
                  {editSaving ? 'Saving…' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showAdd && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-md shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Add Customer</h2>
              <button type="button" onClick={() => setShowAdd(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={submit} className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  maxLength={100}
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Phone</label>
                  <input
                    type="text"
                    maxLength={30}
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    className="w-full px-3 py-2 font-mono border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Balance Due</label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={form.balanceDue}
                    onChange={(e) => setForm({ ...form, balanceDue: Number(e.target.value) })}
                    className="w-full px-3 py-2 font-mono tabular-nums border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Email</label>
                <input
                  type="email"
                  maxLength={120}
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">PAN (9 digits)</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={15}
                    placeholder="Optional"
                    value={form.pan}
                    onChange={(e) => setForm({ ...form, pan: e.target.value })}
                    className="w-full px-3 py-2 font-mono border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Address</label>
                  <input
                    type="text"
                    maxLength={160}
                    placeholder="City / District"
                    value={form.address}
                    onChange={(e) => setForm({ ...form, address: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.isVatRegistered}
                  onChange={(e) => setForm({ ...form, isVatRegistered: e.target.checked })}
                  className="w-4 h-4 accent-[#107c41]"
                />
                <span>VAT registered customer (buyer PAN required on tax invoice)</span>
              </label>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Notes</label>
                <textarea
                  rows={2}
                  maxLength={300}
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              {error && (
                <p className="text-[11.5px] text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">{error}</p>
              )}
              <div className="pt-2 flex items-center justify-end gap-2">
                <button type="button" onClick={() => setShowAdd(false)} className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md"
                >
                  {saving ? 'Saving...' : 'Save Customer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

interface SuppliersSheetProps {
  currency: CurrencyCode;
  suppliers: Supplier[];
  purchases?: Purchase[];
  shopName?: string;
  onAdd: (input: SupplierInput) => Promise<void>;
  onUpdate: (id: string, patch: Partial<SupplierInput>) => Promise<void>;
  onDelete: (s: Supplier) => Promise<void>;
  onActiveCellChange: (info: ActiveCellInfo | null) => void;
}

export function SuppliersSheet({
  currency,
  suppliers,
  purchases = [],
  shopName = 'My Shop',
  onAdd,
  onUpdate,
  onDelete,
  onActiveCellChange,
}: SuppliersSheetProps) {
  const [ledgerParty, setLedgerParty] = useState<Supplier | null>(null);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const [editForm, setEditForm] = useState<SupplierInput>({ name: '', contactPerson: '', phone: '', email: '', pan: '', address: '', isVatRegistered: false, leadTimeDays: 5, balanceOwed: 0, notes: '' });
  const [editError, setEditError] = useState('');
  const [editSaving, setEditSaving] = useState(false);

  const openEditSupplier = (s: Supplier) => {
    setEditingSupplier(s);
    setEditError('');
    setEditForm({
      name: s.name, contactPerson: s.contactPerson, phone: s.phone, email: s.email, pan: s.pan,
      address: s.address, isVatRegistered: s.isVatRegistered, leadTimeDays: s.leadTimeDays,
      balanceOwed: s.balanceOwed, notes: s.notes,
    });
  };

  const submitEditSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSupplier) return;
    setEditError('');
    const pan = editForm.pan.replace(/[\s-]/g, '').trim();
    if (pan && !PAN_PATTERN.test(pan)) {
      setEditError('Supplier PAN must be exactly 9 digits.');
      return;
    }
    setEditSaving(true);
    try {
      await onUpdate(editingSupplier.id, { ...editForm, pan, address: editForm.address.trim() });
      setEditingSupplier(null);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Could not save supplier.');
    } finally {
      setEditSaving(false);
    }
  };
  const [search, setSearch] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState<SupplierInput>({
    name: '',
    contactPerson: '',
    phone: '',
    email: '',
    pan: '',
    address: '',
    isVatRegistered: false,
    leadTimeDays: 5,
    balanceOwed: 0,
    notes: '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return suppliers.filter(
      (s) =>
        !q ||
        s.name.toLowerCase().includes(q) ||
        s.contactPerson.toLowerCase().includes(q) ||
        s.email.toLowerCase().includes(q) ||
        s.pan.toLowerCase().includes(q)
    );
  }, [suppliers, search]);

  const columns: GridColumn<Supplier>[] = useMemo(
    () => [
      { key: 'name', header: 'Supplier Name', getValue: (r) => r.name, summary: (rows) => `${rows.length} suppliers` },
      { key: 'contactPerson', header: 'Contact Person', getValue: (r) => r.contactPerson },
      { key: 'phone', header: 'Phone', mono: true, getValue: (r) => r.phone },
      { key: 'email', header: 'Email', getValue: (r) => r.email },
      { key: 'pan', header: 'PAN', mono: true, getValue: (r) => r.pan },
      { key: 'address', header: 'Address', getValue: (r) => r.address },
      {
        key: 'isVatRegistered',
        header: 'VAT',
        align: 'center',
        getValue: (r) => (r.isVatRegistered ? 'VAT Registered' : '—'),
        format: (v) => {
          const s = String(v);
          return s === '—' ? (
            <span className="text-slate-400">—</span>
          ) : (
            <span className="text-[10.5px] font-medium text-emerald-700 whitespace-nowrap">{s}</span>
          );
        },
      },
      {
        key: 'leadTimeDays',
        header: 'Lead Time (d)',
        mono: true,
        align: 'right',
        
        type: 'number',
        getValue: (r) => r.leadTimeDays,
      },
      {
        key: 'balanceOwed',
        header: 'Balance Owed',
        mono: true,
        align: 'right',
        
        type: 'number',
        getValue: (r) => r.balanceOwed,
        format: (v) => (
          <span className={Number(v) > 0 ? 'text-amber-700 font-semibold' : 'text-slate-700'}>
            {formatMoney(Number(v), currency)}
          </span>
        ),
        summary: (rows) => formatMoney(rows.reduce((a, r) => a + r.balanceOwed, 0), currency),
      },
      { key: 'notes', header: 'Notes', getValue: (r) => r.notes },
      {
        key: 'ledger',
        header: 'Ledger',
        align: 'center',
        getValue: (r) => r.id,
        format: (_v, row) => (
          <button type="button" title="Party ledger" onClick={() => setLedgerParty(row)} className="inline-flex items-center justify-center w-7 h-7 rounded-md text-slate-500 hover:text-[#107c41] hover:bg-slate-100">
            <BookOpen className="w-4 h-4" />
          </button>
        ),
      },
      {
        key: 'edit',
        header: 'Edit',
        align: 'center',
        getValue: (r) => r.id,
        format: (_v, row) => (
          <button type="button" title="Edit supplier" onClick={() => openEditSupplier(row)} className="inline-flex items-center justify-center w-7 h-7 rounded-md text-slate-500 hover:text-[#107c41] hover:bg-slate-100">
            <Pencil className="w-4 h-4" />
          </button>
        ),
      },
    ],
    [currency]
  );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const pan = form.pan.replace(/[\s-]/g, '').trim();
    if (pan && !PAN_PATTERN.test(pan)) {
      setError('Supplier PAN must be exactly 9 digits.');
      return;
    }
    setSaving(true);
    try {
      await onAdd({ ...form, pan, address: form.address.trim() });
      setForm({ name: '', contactPerson: '', phone: '', email: '', pan: '', address: '', isVatRegistered: false, leadTimeDays: 5, balanceOwed: 0, notes: '' });
      setShowAdd(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add supplier.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-white ls-scrollbar-safe">
      <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search supplier, contact, PAN..."
            className="pl-8 pr-3 py-1.5 w-60 text-xs bg-white border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
          />
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              exportSheetFile(
                'Suppliers',
                ['Supplier Name', 'Contact Person', 'Phone', 'Email', 'PAN', 'Address', 'VAT Registered', 'Lead Time (Days)', 'Balance Owed', 'Notes'],
                filtered.map((s) => [s.name, s.contactPerson, s.phone, s.email, s.pan, s.address, s.isVatRegistered ? 'Yes' : 'No', s.leadTimeDays, s.balanceOwed, s.notes]),
                'xlsx'
              )
            }
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md"
          >
            <Download className="w-3.5 h-3.5" />
            Excel
          </button>
          <button
            type="button"
            onClick={() => {
              setError('');
              setShowAdd(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] rounded-md"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Supplier
          </button>
        </div>
      </div>

      <SpreadsheetGrid
        rows={filtered}
        columns={columns}
        onDeleteRow={(row) => {
          onDelete(row);
        }}
        onActiveCellChange={onActiveCellChange}
        emptyTitle="No suppliers saved yet"
        emptyDescription="Track wholesale vendors, lead times, and payable balances inside your private workbook."
        emptyAction={
          <button
            type="button"
            onClick={() => setShowAdd(true)}
            className="px-4 py-2 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] rounded-md"
          >
            Add First Supplier
          </button>
        }
      />

      {ledgerParty && (
        <PartyLedgerModal
          party={ledgerParty}
          kind="supplier"
          currency={currency}
          shopName={shopName}
          purchases={purchases}
          balance={ledgerParty.balanceOwed}
          onClose={() => setLedgerParty(null)}
        />
      )}

      {editingSupplier && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-md shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Edit Supplier</h2>
              <button type="button" onClick={() => setEditingSupplier(null)} className="p-1 text-slate-400 hover:text-slate-700" aria-label="Close"><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={submitEditSupplier} className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Supplier Name</label>
                <input required maxLength={100} value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Contact Person</label>
                  <input maxLength={80} value={editForm.contactPerson} onChange={(e) => setEditForm({ ...editForm, contactPerson: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Phone</label>
                  <input maxLength={30} value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} className="w-full px-3 py-2 font-mono border border-slate-200 rounded-md focus:border-[#107c41] outline-none" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Email</label>
                  <input maxLength={120} value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">PAN (9 digits)</label>
                  <input maxLength={15} inputMode="numeric" value={editForm.pan} onChange={(e) => setEditForm({ ...editForm, pan: e.target.value })} className="w-full px-3 py-2 font-mono border border-slate-200 rounded-md focus:border-[#107c41] outline-none" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Lead Time (days)</label>
                  <input type="number" min="0" value={editForm.leadTimeDays} onChange={(e) => setEditForm({ ...editForm, leadTimeDays: Number(e.target.value) })} className="w-full px-3 py-2 font-mono tabular-nums border border-slate-200 rounded-md focus:border-[#107c41] outline-none" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Balance Owed</label>
                  <input type="number" step="any" min="0" value={editForm.balanceOwed} onChange={(e) => setEditForm({ ...editForm, balanceOwed: Number(e.target.value) })} className="w-full px-3 py-2 font-mono tabular-nums border border-slate-200 rounded-md focus:border-[#107c41] outline-none" />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Address</label>
                <input maxLength={160} value={editForm.address} onChange={(e) => setEditForm({ ...editForm, address: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none" />
              </div>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={editForm.isVatRegistered} onChange={(e) => setEditForm({ ...editForm, isVatRegistered: e.target.checked })} className="accent-[#107c41]" />
                VAT Registered
              </label>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Notes</label>
                <input maxLength={200} value={editForm.notes} onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none" />
              </div>
              {editError && <p className="text-[11.5px] text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">{editError}</p>}
              <div className="flex items-center justify-end gap-2 pt-1">
                <button type="button" onClick={() => setEditingSupplier(null)} className="px-4 py-2 font-medium text-slate-700 hover:bg-slate-100 rounded-md">Cancel</button>
                <button type="submit" disabled={editSaving} className="px-4 py-2 font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md">
                  {editSaving ? 'Saving…' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showAdd && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-md shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Add Supplier</h2>
              <button type="button" onClick={() => setShowAdd(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={submit} className="p-5 grid grid-cols-2 gap-3 text-xs">
              <div className="col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Supplier Name</label>
                <input
                  type="text"
                  required
                  maxLength={100}
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              <div className="col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Contact Person</label>
                <input
                  type="text"
                  maxLength={100}
                  value={form.contactPerson}
                  onChange={(e) => setForm({ ...form, contactPerson: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Phone</label>
                <input
                  type="text"
                  maxLength={30}
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  className="w-full px-3 py-2 font-mono border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Lead Time (days)</label>
                <input
                  type="number"
                  min="0"
                  max="365"
                  value={form.leadTimeDays}
                  onChange={(e) => setForm({ ...form, leadTimeDays: Number(e.target.value) })}
                  className="w-full px-3 py-2 font-mono tabular-nums border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Email</label>
                <input
                  type="email"
                  maxLength={120}
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Balance Owed</label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={form.balanceOwed}
                  onChange={(e) => setForm({ ...form, balanceOwed: Number(e.target.value) })}
                  className="w-full px-3 py-2 font-mono tabular-nums border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">PAN (9 digits)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={15}
                  placeholder="Optional"
                  value={form.pan}
                  onChange={(e) => setForm({ ...form, pan: e.target.value })}
                  className="w-full px-3 py-2 font-mono border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Address</label>
                <input
                  type="text"
                  maxLength={160}
                  placeholder="City / District"
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              <label className="col-span-2 flex items-center gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.isVatRegistered}
                  onChange={(e) => setForm({ ...form, isVatRegistered: e.target.checked })}
                  className="w-4 h-4 accent-[#107c41]"
                />
                <span>VAT registered supplier (eligible for input VAT credit)</span>
              </label>
              <div className="col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Notes</label>
                <textarea
                  rows={2}
                  maxLength={300}
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-md focus:border-[#107c41] outline-none"
                />
              </div>
              {error && (
                <p className="col-span-2 text-[11.5px] text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
                  {error}
                </p>
              )}
              <div className="col-span-2 pt-2 flex items-center justify-end gap-2">
                <button type="button" onClick={() => setShowAdd(false)} className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md"
                >
                  {saving ? 'Saving...' : 'Save Supplier'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
