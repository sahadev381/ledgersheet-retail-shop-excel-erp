import { useCallback, useEffect, useState } from 'react';
import { ArrowRightLeft, Landmark, Plus, Wallet } from 'lucide-react';
import { createMoneyAccount, fetchMoneyAccounts, transferMoneyAccounts } from '../lib/erpService';
import { CurrencyCode, MoneyAccount, MoneyAccountKind, formatMoney, todayIso } from '../types/erp';

interface AccountsSheetProps {
  currency: CurrencyCode;
  onChanged: () => void;
  notify: (msg: string) => void;
}

const inputCls =
  'w-full px-2.5 py-1.5 text-sm border border-slate-200 rounded-md focus:border-[#107c41] outline-none bg-white';

const KIND_LABELS: Record<MoneyAccountKind, string> = {
  cash: 'Cash',
  bank: 'Bank',
  wallet: 'Digital Wallet',
  card: 'Card',
};

export function AccountsSheet({ currency, onChanged, notify }: AccountsSheetProps) {
  const [accounts, setAccounts] = useState<MoneyAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [newName, setNewName] = useState('');
  const [newKind, setNewKind] = useState<MoneyAccountKind>('bank');
  const [newOpening, setNewOpening] = useState('');

  const [fromId, setFromId] = useState('');
  const [toId, setToId] = useState('');
  const [transferAmount, setTransferAmount] = useState('');
  const [transferDate, setTransferDate] = useState(todayIso());

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const accs = await fetchMoneyAccounts();
      setAccounts(accs);
      if (accs[0] && !fromId) setFromId(accs[0].id);
      if (accs[1] && !toId) setToId(accs[1].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load accounts.');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAdd = async () => {
    setBusy(true);
    setError(null);
    try {
      const created = await createMoneyAccount({
        name: newName.trim(),
        kind: newKind,
        openingBalance: newOpening === '' ? 0 : Number(newOpening),
      });
      setAccounts((prev) => [...prev, created]);
      setNewName('');
      setNewOpening('');
      notify(`Account ${created.name} created.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create account.');
    } finally {
      setBusy(false);
    }
  };

  const handleTransfer = async () => {
    setBusy(true);
    setError(null);
    try {
      await transferMoneyAccounts({
        fromAccountId: fromId,
        toAccountId: toId,
        amount: Number(transferAmount),
        date: transferDate,
      });
      setTransferAmount('');
      notify('Transfer recorded.');
      await load();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Transfer failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex-1 min-h-0 overflow-auto p-4">
      <div className="max-w-5xl mx-auto">
        <div className="flex items-center gap-2 mb-3">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Landmark className="w-4 h-4" /> Cash &amp; Banks
          </h2>
          <span className="text-[11px] text-slate-500">{accounts.length} accounts</span>
        </div>

        <p className="text-[11px] text-slate-400 mb-3">
          Named money accounts (Cash, Bank, eSewa, Khalti, Fonepay…) — balance = opening + recorded payments/transfers. Counter-sale cash ko total Accounting ma GL Cash ma dekhhinchha.
        </p>

        {error && <p className="text-[11.5px] text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2 mb-3">{error}</p>}

        {loading ? (
          <p className="text-sm text-slate-500 py-8 text-center">Loading accounts…</p>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 mb-4">
            {accounts.map((a) => (
              <div key={a.id} className="bg-white border border-slate-200 rounded-lg p-3.5">
                <p className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                  <Wallet className="w-3.5 h-3.5 text-[#107c41]" /> {a.name}
                </p>
                <p className="text-[10px] uppercase tracking-wide text-slate-400 mt-0.5">{KIND_LABELS[a.kind]}</p>
                <p className={`text-lg font-bold tabular-nums mt-1 ${a.balance < 0 ? 'text-red-600' : 'text-slate-900'}`}>{formatMoney(a.balance, currency)}</p>
                <p className="text-[11px] text-slate-400">Opening {formatMoney(a.openingBalance, currency)}</p>
              </div>
            ))}
          </div>
        )}

        <div className="grid md:grid-cols-2 gap-4">
          <section className="bg-white border border-slate-200 rounded-lg p-4">
            <h3 className="text-xs font-bold text-slate-800 mb-3 flex items-center gap-1.5"><Plus className="w-3.5 h-3.5" /> Add Account</h3>
            <div className="space-y-2 text-xs">
              <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Account name (e.g. Nabil Bank)" maxLength={80} className={inputCls} />
              <div className="grid grid-cols-2 gap-2">
                <select value={newKind} onChange={(e) => setNewKind(e.target.value as MoneyAccountKind)} className={inputCls}>
                  <option value="cash">Cash</option>
                  <option value="bank">Bank</option>
                  <option value="wallet">Digital Wallet</option>
                  <option value="card">Card</option>
                </select>
                <input value={newOpening} onChange={(e) => setNewOpening(e.target.value)} inputMode="decimal" placeholder="Opening balance" className={inputCls} />
              </div>
              <button
                type="button"
                disabled={busy || !newName.trim()}
                onClick={() => void handleAdd()}
                className="px-3 py-2 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md"
              >
                {busy ? 'Adding…' : 'Add Account'}
              </button>
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-lg p-4">
            <h3 className="text-xs font-bold text-slate-800 mb-3 flex items-center gap-1.5"><ArrowRightLeft className="w-3.5 h-3.5" /> Transfer Between Accounts</h3>
            <div className="space-y-2 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-medium text-slate-500 mb-0.5">From</label>
                  <select value={fromId} onChange={(e) => setFromId(e.target.value)} className={inputCls}>
                    {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-medium text-slate-500 mb-0.5">To</label>
                  <select value={toId} onChange={(e) => setToId(e.target.value)} className={inputCls}>
                    {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-medium text-slate-500 mb-0.5">Amount</label>
                  <input value={transferAmount} onChange={(e) => setTransferAmount(e.target.value)} inputMode="decimal" className={inputCls} />
                </div>
                <div>
                  <label className="block text-[10px] font-medium text-slate-500 mb-0.5">Date</label>
                  <input type="date" value={transferDate} onChange={(e) => setTransferDate(e.target.value)} className={inputCls} />
                </div>
              </div>
              <button
                type="button"
                disabled={busy || !fromId || !toId || fromId === toId || !(Number(transferAmount) > 0)}
                onClick={() => void handleTransfer()}
                className="px-3 py-2 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-60 rounded-md"
              >
                {busy ? 'Transferring…' : 'Transfer Now'}
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
