import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, ReceiptText, Trash2, X } from 'lucide-react';
import { convertEstimate, createEstimate, deleteEstimate, fetchEstimates, updateEstimateStatus } from '../lib/erpService';
import { CurrencyCode, Customer, Estimate, PAYMENT_METHODS, PaymentMethod, Product, formatMoney, todayIso } from '../types/erp';

interface EstimatesSheetProps {
  currency: CurrencyCode;
  products: Product[];
  customers: Customer[];
  vatRegistered: boolean;
  taxRate: number;
  priceIncludesVat: boolean;
  onChanged: () => void;
  notify: (msg: string) => void;
}

interface DraftLine {
  productId: string;
  qty: string;
  unitPrice: string;
  discount: string;
}

const inputCls =
  'w-full px-2.5 py-1.5 text-sm border border-slate-200 rounded-md focus:border-[#107c41] outline-none bg-white';

const STATUS_STYLES: Record<Estimate['status'], string> = {
  Open: 'bg-amber-50 text-amber-700 border-amber-200',
  Converted: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Expired: 'bg-slate-100 text-slate-500 border-slate-200',
};

export function EstimatesSheet({ currency, products, customers, vatRegistered, taxRate, priceIncludesVat, onChanged, notify }: EstimatesSheetProps) {
  const [estimates, setEstimates] = useState<Estimate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [convertTarget, setConvertTarget] = useState<Estimate | null>(null);
  const [convertMethod, setConvertMethod] = useState<PaymentMethod>('Cash');

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [billDiscount, setBillDiscount] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([{ productId: products[0]?.id ?? '', qty: '1', unitPrice: String(products[0]?.sellPrice ?? 0), discount: '0' }]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setEstimates(await fetchEstimates());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load estimates.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const preview = useMemo(() => {
    let subtotal = 0;
    for (const l of lines) subtotal += (Number(l.qty) || 0) * (Number(l.unitPrice) || 0);
    const discountAmount = Math.min(subtotal, Math.max(0, Number(billDiscount) || 0));
    const taxableBase = Math.max(0, subtotal - discountAmount);
    let taxAmount = 0;
    let totalAmount = taxableBase;
    if (vatRegistered && taxableBase > 0) {
      if (priceIncludesVat) taxAmount = Math.round(((taxableBase * taxRate) / (100 + taxRate)) * 100) / 100;
      else {
        taxAmount = Math.round(((taxableBase * taxRate) / 100) * 100) / 100;
        totalAmount = Math.round((taxableBase + taxAmount) * 100) / 100;
      }
    }
    return { subtotal: Math.round(subtotal * 100) / 100, discountAmount, taxAmount, totalAmount };
  }, [lines, billDiscount, vatRegistered, taxRate, priceIncludesVat]);

  const openAdd = () => {
    setError(null);
    setCustomerName('');
    setCustomerPhone('');
    setValidUntil('');
    setBillDiscount('');
    setLines([{ productId: products[0]?.id ?? '', qty: '1', unitPrice: String(products[0]?.sellPrice ?? 0), discount: '0' }]);
    setShowAdd(true);
  };

  const setLine = (idx: number, patch: Partial<DraftLine>) => {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  };

  const onLineProduct = (idx: number, productId: string) => {
    const p = products.find((x) => x.id === productId);
    setLine(idx, { productId, unitPrice: p ? String(p.sellPrice) : '0' });
  };

  const handleCreate = async () => {
    setBusyId('create');
    setError(null);
    try {
      const created = await createEstimate({
        date: todayIso(),
        customerName: customerName.trim() || 'Walk-in Customer',
        customerPhone: customerPhone.trim() || undefined,
        validUntil: validUntil || undefined,
        discountAmount: Number(billDiscount) || 0,
        items: lines.map((l) => ({
          productId: l.productId || undefined,
          productName: products.find((p) => p.id === l.productId)?.name,
          qty: Number(l.qty),
          unitPrice: Number(l.unitPrice),
          discount: Number(l.discount) || 0,
        })),
      });
      setEstimates((prev) => [created, ...prev]);
      setShowAdd(false);
      notify(`Estimate ${created.estimateNo} created.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create estimate.');
    } finally {
      setBusyId(null);
    }
  };

  const handleConvert = async () => {
    if (!convertTarget) return;
    setBusyId(convertTarget.id);
    setError(null);
    try {
      const updated = await convertEstimate(convertTarget.id, convertMethod);
      setEstimates((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
      setConvertTarget(null);
      notify(`${updated.estimateNo} converted to sale(s).`);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not convert estimate.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (est: Estimate) => {
    setBusyId(est.id);
    setError(null);
    try {
      await deleteEstimate(est.id);
      setEstimates((prev) => prev.filter((e) => e.id !== est.id));
      notify(`Deleted estimate ${est.estimateNo}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete estimate.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleStatus = async (est: Estimate) => {
    setBusyId(est.id);
    setError(null);
    try {
      const updated = await updateEstimateStatus(est.id, est.status === 'Expired' ? 'Open' : 'Expired');
      setEstimates((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update estimate.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flex-1 min-h-0 overflow-auto p-4">
      <div className="max-w-5xl mx-auto">
        <div className="flex items-center gap-2 mb-3">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <ReceiptText className="w-4 h-4" /> Estimates / Quotations
          </h2>
          <span className="text-[11px] text-slate-500">{estimates.filter((e) => e.status === 'Open').length} open</span>
          <button
            type="button"
            onClick={openAdd}
            className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] rounded-md"
          >
            <Plus className="w-3.5 h-3.5" /> New Estimate
          </button>
        </div>

        {error && <p className="text-[11.5px] text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2 mb-3">{error}</p>}

        {loading ? (
          <p className="text-sm text-slate-500 py-8 text-center">Loading estimates…</p>
        ) : estimates.length === 0 ? (
          <p className="text-sm text-slate-500 bg-white border border-slate-200 rounded-lg px-4 py-8 text-center">
            No estimates yet. Customer lai quote pathauna New Estimate bata suru garnus — pachhi ek-click sale ma convert huncha.
          </p>
        ) : (
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-400 border-b border-slate-200 bg-slate-50">
                  <th className="px-3 py-2 font-medium">Estimate</th>
                  <th className="px-3 py-2 font-medium">Customer</th>
                  <th className="px-3 py-2 font-medium">Valid Until</th>
                  <th className="px-3 py-2 font-medium text-right">Total</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {estimates.map((e) => (
                  <tr key={e.id} className="border-b border-slate-100 last:border-0">
                    <td className="px-3 py-2">
                      <span className="font-mono font-semibold text-slate-800">{e.estimateNo}</span>
                      <span className="text-slate-400"> · {e.date}</span>
                      <span className="block text-slate-400">{e.items.length} item{e.items.length === 1 ? '' : 's'}</span>
                    </td>
                    <td className="px-3 py-2 text-slate-700">{e.customerName}{e.customerPhone ? <span className="text-slate-400"> · {e.customerPhone}</span> : null}</td>
                    <td className="px-3 py-2 tabular-nums text-slate-500">{e.validUntil || '—'}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">{formatMoney(e.totalAmount, currency)}</td>
                    <td className="px-3 py-2">
                      <span className={`px-2 py-0.5 text-[10px] font-semibold rounded-full border ${STATUS_STYLES[e.status]}`}>{e.status}</span>
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex items-center justify-end gap-1.5">
                        {e.status === 'Open' && (
                          <button type="button" disabled={busyId === e.id} onClick={() => setConvertTarget(e)} className="px-2.5 py-1.5 text-[11px] font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md">
                            Convert to Sale
                          </button>
                        )}
                        {e.status !== 'Converted' && (
                          <button type="button" disabled={busyId === e.id} onClick={() => void handleToggleStatus(e)} className="px-2.5 py-1.5 text-[11px] font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-60 rounded-md">
                            {e.status === 'Expired' ? 'Reopen' : 'Expire'}
                          </button>
                        )}
                        {e.status !== 'Converted' && (
                          <button type="button" disabled={busyId === e.id} onClick={() => void handleDelete(e)} className="p-1.5 text-red-500 hover:text-red-700 disabled:opacity-60" aria-label={`Delete ${e.estimateNo}`}>
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showAdd && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-2xl shadow-xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
              <h2 className="text-sm font-semibold text-slate-900">New Estimate</h2>
              <button type="button" onClick={() => setShowAdd(false)} className="p-1 text-slate-400 hover:text-slate-700" aria-label="Close"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-5 space-y-3 overflow-auto text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Customer</label>
                  <input list="estimate-customers" value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Walk-in Customer" className={inputCls} />
                  <datalist id="estimate-customers">{customers.map((c) => <option key={c.id} value={c.name} />)}</datalist>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Phone (optional)</label>
                  <input value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Valid Until (optional)</label>
                  <input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Bill Discount (NPR)</label>
                  <input value={billDiscount} onChange={(e) => setBillDiscount(e.target.value)} inputMode="decimal" placeholder="0" className={inputCls} />
                </div>
              </div>

              <div className="space-y-2">
                {lines.map((l, idx) => (
                  <div key={idx} className="grid grid-cols-[1fr_70px_90px_90px_28px] gap-2 items-end">
                    <div>
                      <label className="block text-[10px] font-medium text-slate-500 mb-0.5">Product</label>
                      <select value={l.productId} onChange={(e) => onLineProduct(idx, e.target.value)} className={inputCls}>
                        {products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] font-medium text-slate-500 mb-0.5">Qty</label>
                      <input value={l.qty} onChange={(e) => setLine(idx, { qty: e.target.value })} inputMode="decimal" className={inputCls} />
                    </div>
                    <div>
                      <label className="block text-[10px] font-medium text-slate-500 mb-0.5">Price</label>
                      <input value={l.unitPrice} onChange={(e) => setLine(idx, { unitPrice: e.target.value })} inputMode="decimal" className={inputCls} />
                    </div>
                    <div>
                      <label className="block text-[10px] font-medium text-slate-500 mb-0.5">Discount</label>
                      <input value={l.discount} onChange={(e) => setLine(idx, { discount: e.target.value })} inputMode="decimal" className={inputCls} />
                    </div>
                    <button type="button" disabled={lines.length === 1} onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))} className="p-1.5 text-red-500 hover:text-red-700 disabled:opacity-30" aria-label="Remove line">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => setLines((prev) => [...prev, { productId: products[0]?.id ?? '', qty: '1', unitPrice: String(products[0]?.sellPrice ?? 0), discount: '0' }])}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-[#107c41] bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Item
                </button>
              </div>

              <div className="border-t border-slate-200 pt-2 space-y-1 max-w-xs ml-auto">
                <div className="flex justify-between"><span>Subtotal</span><span className="tabular-nums">{formatMoney(preview.subtotal, currency)}</span></div>
                {preview.discountAmount > 0 && <div className="flex justify-between text-slate-500"><span>Bill discount</span><span className="tabular-nums">−{formatMoney(preview.discountAmount, currency)}</span></div>}
                {vatRegistered && preview.taxAmount > 0 && <div className="flex justify-between text-slate-500"><span>VAT {taxRate}% {priceIncludesVat ? '(included)' : ''}</span><span className="tabular-nums">{formatMoney(preview.taxAmount, currency)}</span></div>}
                <div className="flex justify-between font-bold text-slate-900 text-sm"><span>Total</span><span className="tabular-nums">{formatMoney(preview.totalAmount, currency)}</span></div>
              </div>
            </div>
            <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
              <button type="button" onClick={() => setShowAdd(false)} className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md">Cancel</button>
              <button
                type="button"
                disabled={busyId === 'create'}
                onClick={() => void handleCreate()}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md"
              >
                {busyId === 'create' ? 'Creating…' : 'Create Estimate'}
              </button>
            </div>
          </div>
        </div>
      )}

      {convertTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-sm shadow-xl p-5 text-xs space-y-3">
            <h2 className="text-sm font-semibold text-slate-900">Convert {convertTarget.estimateNo} to Sale</h2>
            <p className="text-slate-600">
              {convertTarget.items.length} item(s) · Total {formatMoney(convertTarget.totalAmount, currency)} — har item ko alag sale invoice banchha ra stock deduct huncha.
            </p>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Payment Method</label>
              <select value={convertMethod} onChange={(e) => setConvertMethod(e.target.value as PaymentMethod)} className={inputCls}>
                {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{m}{m === 'Credit' ? ' (udhaaro)' : ''}</option>)}
              </select>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button type="button" onClick={() => setConvertTarget(null)} className="px-4 py-2 font-medium text-slate-700 hover:bg-slate-100 rounded-md">Cancel</button>
              <button type="button" disabled={busyId === convertTarget.id} onClick={() => void handleConvert()} className="px-4 py-2 font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md">
                {busyId === convertTarget.id ? 'Converting…' : 'Convert to Sale'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
