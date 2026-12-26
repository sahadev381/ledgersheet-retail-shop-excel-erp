import { useMemo, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import type { CurrencyCode } from '../../types/erp';
import { formatMoney, todayIso } from '../../types/erp';
import type { AccountBalance, JournalEntry } from '../../types/accounting';
import { createManualJournal } from '../../lib/erpService';
import { AccountSelect, BalancedBadge, INPUT_DATE, INPUT_NUMBER, INPUT_SELECT, INPUT_TEXT, r2, toNumber } from './shared';

interface LineDraft {
  key: number;
  accountId: string;
  debit: string;
  credit: string;
}

let lineKeySeq = 0;
function makeLine(accountId = '', debit = '', credit = ''): LineDraft {
  lineKeySeq += 1;
  return { key: lineKeySeq, accountId, debit, credit };
}

interface JournalEntryModalProps {
  accounts: AccountBalance[];
  currency: CurrencyCode;
  onClose: () => void;
  onSaved: (entry: JournalEntry) => void;
}

/** Manual double-entry journal voucher: must balance before the server accepts it. */
export function JournalEntryModal({ accounts, currency, onClose, onSaved }: JournalEntryModalProps) {
  const [date, setDate] = useState(todayIso());
  const [narration, setNarration] = useState('');
  const [lines, setLines] = useState<LineDraft[]>(() => [makeLine(), makeLine()]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const totals = useMemo(() => {
    let debit = 0;
    let credit = 0;
    for (const line of lines) {
      debit += toNumber(line.debit);
      credit += toNumber(line.credit);
    }
    return { debit: r2(debit), credit: r2(credit), diff: r2(debit - credit) };
  }, [lines]);

  const canSubmit = totals.debit > 0 && Math.abs(totals.diff) <= 0.005 && !saving;

  const updateLine = (key: number, patch: Partial<LineDraft>) => {
    setLines((prev) => prev.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  };

  const removeLine = (key: number) => {
    setLines((prev) => (prev.length <= 2 ? prev : prev.filter((line) => line.key !== key)));
  };

  const handleSubmit = async () => {
    if (saving) return;
    setError(null);
    if (!date) {
      setError('Choose a journal date.');
      return;
    }
    const payloadLines: { accountId: string; debit: number; credit: number }[] = [];
    for (const line of lines) {
      const debit = toNumber(line.debit);
      const credit = toNumber(line.credit);
      if (!line.accountId && debit === 0 && credit === 0) continue;
      if (!line.accountId) {
        setError('Select an account for every line with an amount.');
        return;
      }
      if (debit < 0 || credit < 0) {
        setError('Amounts cannot be negative.');
        return;
      }
      if (debit > 0 && credit > 0) {
        setError('A single line cannot have both a debit and a credit.');
        return;
      }
      if (debit === 0 && credit === 0) continue;
      payloadLines.push({ accountId: line.accountId, debit: r2(debit), credit: r2(credit) });
    }
    if (payloadLines.length < 2) {
      setError('A journal entry needs at least two lines with amounts.');
      return;
    }
    if (Math.abs(totals.diff) > 0.005) {
      setError(`Journal entry must balance. Difference is ${formatMoney(Math.abs(totals.diff), currency)}.`);
      return;
    }
    setSaving(true);
    try {
      const entry = await createManualJournal({
        date,
        narration: narration.trim() || 'Manual journal entry',
        lines: payloadLines,
      });
      onSaved(entry);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to post journal entry.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4 overflow-auto">
      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-3xl shadow-xl overflow-hidden my-auto">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div>
            <p className="text-sm font-semibold text-slate-900">New Journal Entry</p>
            <p className="text-[11px] text-slate-500">Manual double-entry voucher · debits must equal credits</p>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 max-h-[70vh] overflow-auto">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block">
              <span className="block text-[11px] font-medium text-slate-500 mb-1">Date (AD)</span>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className={`${INPUT_DATE} w-full`}
              />
            </label>
            <label className="block sm:col-span-2">
              <span className="block text-[11px] font-medium text-slate-500 mb-1">Narration</span>
              <input
                type="text"
                value={narration}
                onChange={(e) => setNarration(e.target.value)}
                placeholder="e.g. Owner capital introduced / Adjusting entry"
                maxLength={300}
                className={`${INPUT_TEXT} w-full`}
              />
            </label>
          </div>

          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <div className="grid grid-cols-[1fr_110px_110px_32px] gap-2 px-3 py-2 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
              <span>Account</span>
              <span className="text-right">Debit (NRS)</span>
              <span className="text-right">Credit (NRS)</span>
              <span />
            </div>
            <div className="divide-y divide-slate-100">
              {lines.map((line) => (
                <div key={line.key} className="grid grid-cols-[1fr_110px_110px_32px] gap-2 items-center px-3 py-2">
                  <AccountSelect
                    accounts={accounts}
                    value={line.accountId}
                    onChange={(accountId) => updateLine(line.key, { accountId })}
                    className={`${INPUT_SELECT} w-full`}
                  />
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={line.debit}
                    onChange={(e) => updateLine(line.key, { debit: e.target.value, credit: e.target.value ? '' : line.credit })}
                    placeholder="0.00"
                    className={`${INPUT_NUMBER} w-full`}
                  />
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={line.credit}
                    onChange={(e) => updateLine(line.key, { credit: e.target.value, debit: e.target.value ? '' : line.debit })}
                    placeholder="0.00"
                    className={`${INPUT_NUMBER} w-full`}
                  />
                  <button
                    type="button"
                    onClick={() => removeLine(line.key)}
                    disabled={lines.length <= 2}
                    title="Remove line"
                    className="p-1.5 text-slate-400 hover:text-red-600 disabled:opacity-30 disabled:hover:text-slate-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
            <div className="px-3 py-2 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setLines((prev) => [...prev, makeLine()])}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-[#107c41] border border-[#107c41]/30 hover:bg-[#e6f4ec] rounded-md"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Line
              </button>
              <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono tabular-nums">
                <span className="text-slate-600">
                  Dr <span className="font-semibold text-slate-900">{formatMoney(totals.debit, currency)}</span>
                </span>
                <span className="text-slate-600">
                  Cr <span className="font-semibold text-slate-900">{formatMoney(totals.credit, currency)}</span>
                </span>
                <BalancedBadge
                  balanced={totals.debit > 0 && Math.abs(totals.diff) <= 0.005}
                  balancedText="Balanced"
                  failText={totals.debit === 0 ? 'Enter amounts' : `Diff ${formatMoney(Math.abs(totals.diff), currency)}`}
                />
              </div>
            </div>
          </div>

          {error && (
            <div className="px-3 py-2 rounded-md border border-red-200 bg-red-50 text-xs text-red-700">{error}</div>
          )}
        </div>

        <div className="px-4 py-3 bg-white border-t border-slate-200 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!canSubmit}
            className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-40 disabled:cursor-not-allowed rounded-md"
          >
            {saving ? 'Posting…' : 'Post Journal Entry'}
          </button>
        </div>
      </div>
    </div>
  );
}
