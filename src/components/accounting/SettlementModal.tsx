import { useState } from 'react';
import { HandCoins, X } from 'lucide-react';
import type { CurrencyCode } from '../../types/erp';
import { EXPENSE_PAYMENT_METHODS, formatMoney, todayIso } from '../../types/erp';
import type { AgingInvoiceRow } from '../../types/accounting';
import { recordSaleReceipt, recordSupplierPayment } from '../../lib/erpService';
import { INPUT_DATE, INPUT_NUMBER, INPUT_SELECT, INPUT_TEXT, r2, toNumber } from './shared';

interface SettlementModalProps {
  kind: 'customer' | 'supplier';
  invoice: AgingInvoiceRow;
  currency: CurrencyCode;
  onClose: () => void;
  onSaved: (message: string) => void | Promise<void>;
}

/**
 * Records a receipt against an unpaid customer invoice (Dr tender / Cr AR) or a
 * payment against a received purchase (Dr AP / Cr tender).
 */
export function SettlementModal({ kind, invoice, currency, onClose, onSaved }: SettlementModalProps) {
  const isCustomer = kind === 'customer';
  const [amount, setAmount] = useState(String(invoice.due));
  const [mode, setMode] = useState('Cash');
  const [date, setDate] = useState(todayIso());
  const [reference, setReference] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async () => {
    if (saving) return;
    setError(null);
    const value = r2(toNumber(amount));
    if (value <= 0) {
      setError('Amount must be greater than zero.');
      return;
    }
    if (value > r2(invoice.due) + 0.005) {
      setError(`Amount cannot exceed the outstanding balance of ${formatMoney(invoice.due, currency)}.`);
      return;
    }
    if (!date) {
      setError('Choose a payment date.');
      return;
    }
    setSaving(true);
    try {
      if (isCustomer) {
        await recordSaleReceipt({
          saleId: invoice.id,
          amount: value,
          mode,
          date,
          reference: reference.trim(),
        });
      } else {
        await recordSupplierPayment({
          purchaseId: invoice.id,
          amount: value,
          mode,
          date,
          reference: reference.trim(),
        });
      }
      await onSaved(
        `${isCustomer ? 'Receipt' : 'Payment'} of ${formatMoney(value, currency)} recorded for ${invoice.docNo}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record settlement.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4 overflow-auto">
      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-md shadow-xl overflow-hidden my-auto">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-2">
            <HandCoins className="w-4 h-4 text-[#107c41]" />
            <div>
              <p className="text-sm font-semibold text-slate-900">
                {isCustomer ? 'Record Customer Receipt' : 'Record Supplier Payment'}
              </p>
              <p className="text-[11px] text-slate-500">
                {invoice.docNo} · {invoice.partyName}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-md bg-slate-50 border border-slate-200 px-2 py-2">
              <p className="text-[10px] font-medium text-slate-500 uppercase tracking-wide">Doc Total</p>
              <p className="mt-0.5 text-xs font-bold font-mono text-slate-800">{formatMoney(invoice.total, currency)}</p>
            </div>
            <div className="rounded-md bg-slate-50 border border-slate-200 px-2 py-2">
              <p className="text-[10px] font-medium text-slate-500 uppercase tracking-wide">Already Paid</p>
              <p className="mt-0.5 text-xs font-bold font-mono text-slate-800">{formatMoney(invoice.paid, currency)}</p>
            </div>
            <div className="rounded-md bg-amber-50 border border-amber-200 px-2 py-2">
              <p className="text-[10px] font-medium text-amber-700 uppercase tracking-wide">Outstanding</p>
              <p className="mt-0.5 text-xs font-bold font-mono text-amber-800">{formatMoney(invoice.due, currency)}</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="block text-[11px] font-medium text-slate-500 mb-1">Amount (NRS)</span>
              <input
                type="number"
                min="0.01"
                max={invoice.due}
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className={`${INPUT_NUMBER} w-full`}
                autoFocus
              />
            </label>
            <label className="block">
              <span className="block text-[11px] font-medium text-slate-500 mb-1">Mode</span>
              <select value={mode} onChange={(e) => setMode(e.target.value)} className={`${INPUT_SELECT} w-full max-w-none`}>
                {EXPENSE_PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="block text-[11px] font-medium text-slate-500 mb-1">Date (AD)</span>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={`${INPUT_DATE} w-full`} />
            </label>
            <label className="block">
              <span className="block text-[11px] font-medium text-slate-500 mb-1">Reference (optional)</span>
              <input
                type="text"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="Cheque / txn ref"
                maxLength={60}
                className={`${INPUT_TEXT} w-full`}
              />
            </label>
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
            disabled={saving}
            className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] disabled:opacity-40 rounded-md"
          >
            {saving ? 'Saving…' : isCustomer ? 'Post Receipt' : 'Post Payment'}
          </button>
        </div>
      </div>
    </div>
  );
}
