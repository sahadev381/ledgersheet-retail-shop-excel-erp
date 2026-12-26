import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowDownCircle, ArrowUpCircle, Plus, X } from 'lucide-react';
import { fetchMoneyAccounts, fetchMoneyPayments, recordMoneyPayment } from '../lib/erpService';
import { CurrencyCode, MoneyAccount, MoneyMovement, Purchase, Sale, formatMoney, todayIso } from '../types/erp';

interface PaymentsSheetProps {
  currency: CurrencyCode;
  sales: Sale[];
  purchases: Purchase[];
  onChanged: () => void;
  notify: (msg: string) => void;
}

const inputCls =
  'w-full px-2.5 py-1.5 text-sm border border-slate-200 rounded-md focus:border-[#107c41] outline-none bg-white';

type FormKind = 'in' | 'out' | 'other_in' | 'other_out';

const KIND_LABELS: Record<MoneyMovement['kind'], string> = {
  in: 'Payment In',
  out: 'Payment Out',
  other_in: 'Other In',
  other_out: 'Other Out',
  transfer_in: 'Transfer In',
  transfer_out: 'Transfer Out',
};

export function PaymentsSheet({ currency, sales, purchases, onChanged, notify }: PaymentsSheetProps) {
  const [movements, setMovements] = useState<MoneyMovement[]>([]);
  const [accounts, setAccounts] = useState<MoneyAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [busy, setBusy] = useState(false);

  const [kind, setKind] = useState<FormKind>('in');
  const [accountId, setAccountId] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayIso());
  const [partyName, setPartyName] = useState('');
  const [saleId, setSaleId] = useState('');
  const [purchaseId, setPurchaseId] = useState('');
  const [reference, setReference] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [accs, movs] = await Promise.all([fetchMoneyAccounts(), fetchMoneyPayments()]);
      setAccounts(accs);
      setMovements(movs);
      if (accs[0] && !accountId) setAccountId(accs[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load payments.');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const accountName = useCallback((id: string) => accounts.find((a) => a.id === id)?.name ?? '—', [accounts]);

  const totalIn = useMemo(
    () => movements.filter((m) => m.kind === 'in' || m.kind === 'other_in').reduce((s, m) => s + m.amount, 0),
    [movements]
  );
  const totalOut = useMemo(
    () => movements.filter((m) => m.kind === 'out' || m.kind === 'other_out').reduce((s, m) => s + m.amount, 0),
    [movements]
  );

  const dueSales = sales.filter((s) => s.status !== 'Voided' && (s.dueAmount ?? 0) > 0);
  const duePurchases = purchases.filter((p) => p.status === 'Received' && (p.dueAmount ?? 0) > 0);

  const openAdd = () => {
    setError(null);
    setKind('in');
    setAmount('');
    setDate(todayIso());
    setPartyName('');
    setSaleId(dueSales[0]?.id ?? '');
    setPurchaseId(duePurchases[0]?.id ?? '');
    setReference('');
    setShowAdd(true);
  };

  const handleSubmit = async () => {
    setBusy(true);
    setError(null);
    try {
      await recordMoneyPayment({
        kind,
        accountId,
        amount: Number(amount),
        date,
        partyName: kind === 'other_in' || kind === 'other_out' ? partyName.trim() : undefined,
        saleId: kind === 'in' ? saleId : undefined,
        purchaseId: kind === 'out' ? purchaseId : undefined,
        reference: reference.trim() || undefined,
      });
      setShowAdd(false);
      notify('Payment recorded.');
      await load();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record payment.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex-1 min-h-0 overflow-auto p-4">
      <div className="max-w-5xl mx-auto">
        <div className="flex items-center gap-2 mb-3">
          <h2 className="text-sm font-bold text-slate-900">Payments (In / Out)</h2>
          <span className="text-[11px] text-emerald-700 inline-flex items-center gap-1"><ArrowDownCircle className="w-3.5 h-3.5" /> {formatMoney(Math.round(totalIn * 100) / 100, currency)}</span>
          <span className="text-[11px] text-red-600 inline-flex items-center gap-1"><ArrowUpCircle className="w-3.5 h-3.5" /> {formatMoney(Math.round(totalOut * 100) / 100, currency)}</span>
          <button type="button" onClick={openAdd} className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] rounded-md">
            <Plus className="w-3.5 h-3.5" /> Record Payment
          </button>
        </div>

        <p className="text-[11px] text-slate-400 mb-3">
          Invoice-linked payments (sale/purchase) udhaaro ghataunchhan ra accounting ma post hunchan. Other In/Out free-form ho (other income/expense).
        </p>

        {error && <p className="text-[11.5px] text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2 mb-3">{error}</p>}

        {loading ? (
          <p className="text-sm text-slate-500 py-8 text-center">Loading payments…</p>
        ) : movements.length === 0 ? (
          <p className="text-sm text-slate-500 bg-white border border-slate-200 rounded-lg px-4 py-8 text-center">
            Kahilyai payment record gareko chaina. Cash masuk/nisk baki record yaha huncha.
          </p>
        ) : (
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-400 border-b border-slate-200 bg-slate-50">
                  <th className="px-3 py-2 font-medium">Date</th>
                  <th className="px-3 py-2 font-medium">Type</th>
                  <th className="px-3 py-2 font-medium">Party</th>
                  <th className="px-3 py-2 font-medium">Account</th>
                  <th className="px-3 py-2 font-medium">Reference</th>
                  <th className="px-3 py-2 font-medium text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {movements.map((m) => {
                  const incoming = m.kind === 'in' || m.kind === 'other_in' || m.kind === 'transfer_in';
                  return (
                    <tr key={m.id} className="border-b border-slate-100 last:border-0">
                      <td className="px-3 py-2 font-mono tabular-nums text-slate-500">{m.date}</td>
                      <td className="px-3 py-2">
                        <span className={`px-2 py-0.5 text-[10px] font-semibold rounded-full border ${incoming ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-red-50 text-red-700 border-red-200'}`}>
                          {KIND_LABELS[m.kind]}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-slate-700">{m.partyName || '—'}</td>
                      <td className="px-3 py-2 text-slate-500">{accountName(m.accountId)}</td>
                      <td className="px-3 py-2 font-mono text-slate-500">{m.reference || '—'}</td>
                      <td className={`px-3 py-2 text-right font-semibold tabular-nums ${incoming ? 'text-emerald-700' : 'text-red-600'}`}>
                        {incoming ? '+' : '−'}{formatMoney(m.amount, currency)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showAdd && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-md shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Record Payment</h2>
              <button type="button" onClick={() => setShowAdd(false)} className="p-1 text-slate-400 hover:text-slate-700" aria-label="Close"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Type</label>
                <select value={kind} onChange={(e) => setKind(e.target.value as FormKind)} className={inputCls}>
                  <option value="in">Payment In — customer bata (invoice)</option>
                  <option value="out">Payment Out — supplier lai (invoice)</option>
                  <option value="other_in">Other In — free-form received</option>
                  <option value="other_out">Other Out — free-form paid</option>
                </select>
              </div>
              {kind === 'in' && (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Sale Invoice (baki bhako)</label>
                  <select value={saleId} onChange={(e) => setSaleId(e.target.value)} className={inputCls}>
                    {dueSales.length === 0 && <option value="">No due sales</option>}
                    {dueSales.map((s) => (
                      <option key={s.id} value={s.id}>{s.invoiceNo} · {s.customerName} · due {formatMoney(s.dueAmount ?? 0, currency)}</option>
                    ))}
                  </select>
                </div>
              )}
              {kind === 'out' && (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Purchase Invoice (baki bhako)</label>
                  <select value={purchaseId} onChange={(e) => setPurchaseId(e.target.value)} className={inputCls}>
                    {duePurchases.length === 0 && <option value="">No due purchases</option>}
                    {duePurchases.map((p) => (
                      <option key={p.id} value={p.id}>{p.poNo} · {p.supplierName} · due {formatMoney(p.dueAmount ?? 0, currency)}</option>
                    ))}
                  </select>
                </div>
              )}
              {(kind === 'other_in' || kind === 'other_out') && (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Party Name</label>
                  <input value={partyName} onChange={(e) => setPartyName(e.target.value)} placeholder="e.g. पुरानो सामान बिक्री, घरभाडा…" className={inputCls} />
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Money Account</label>
                  <select value={accountId} onChange={(e) => setAccountId(e.target.value)} className={inputCls}>
                    {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Amount</label>
                  <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" className={inputCls} />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Date</label>
                  <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Reference (optional)</label>
                  <input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="TXN / cheque no" className={inputCls} />
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button type="button" onClick={() => setShowAdd(false)} className="px-4 py-2 font-medium text-slate-700 hover:bg-slate-100 rounded-md">Cancel</button>
                <button
                  type="button"
                  disabled={busy || !(Number(amount) > 0) || !accountId}
                  onClick={() => void handleSubmit()}
                  className="px-4 py-2 font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md"
                >
                  {busy ? 'Recording…' : 'Record Payment'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
