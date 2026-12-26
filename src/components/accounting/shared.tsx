import { useMemo } from 'react';
import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { AccountType, AccountingTab } from '../../types/accounting';
import { ACCOUNT_TYPES, ACCOUNT_TYPE_LABELS } from '../../types/accounting';
import type { AccountBalance } from '../../types/accounting';
import { bsToAd, fiscalYearStartBs } from '../../lib/nepaliDate';

export { ACCOUNT_TYPES, ACCOUNT_TYPE_LABELS };

// ---- Constants ----

export const ACCOUNTING_TABS: { id: AccountingTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'trial-balance', label: 'Trial Balance' },
  { id: 'profit-loss', label: 'Profit & Loss' },
  { id: 'balance-sheet', label: 'Balance Sheet' },
  { id: 'journal', label: 'Journal' },
  { id: 'ledger', label: 'Ledger' },
  { id: 'cash-book', label: 'Cash & Bank' },
  { id: 'aging', label: 'AR / AP Aging' },
  { id: 'stock', label: 'Stock Valuation' },
  { id: 'accounts', label: 'Chart of Accounts' },
  { id: 'sales-register', label: 'Sales Register' },
  { id: 'purchase-register', label: 'Purchase Register' },
  { id: 'vat-return', label: 'VAT Return' },
  { id: 'notes', label: 'Credit / Debit Notes' },
  { id: 'tds', label: 'TDS Register' },
  { id: 'tax-config', label: 'Tax Config' },
];

export const ENTRY_TYPE_LABELS: Record<string, string> = {
  sale: 'Sale',
  sale_void: 'Sale Void',
  sale_adjustment: 'Sale Reclass',
  purchase: 'Purchase',
  purchase_cancel: 'Purchase Cancel',
  purchase_adjustment: 'Purchase Reclass',
  expense: 'Expense',
  receipt: 'Receipt',
  payment: 'Payment',
  opening: 'Opening',
  adjustment: 'Stock Adjustment',
  manual: 'Manual',
};

export const JOURNAL_SOURCE_FILTERS: { value: string; label: string }[] = [
  { value: '', label: 'All sources' },
  { value: 'sale', label: 'Sales' },
  { value: 'purchase', label: 'Purchases' },
  { value: 'expense', label: 'Expenses' },
  { value: 'payment', label: 'Receipts & Payments' },
  { value: 'manual', label: 'Manual journals' },
  { value: 'product_opening', label: 'Opening stock' },
  { value: 'stock_adjustment', label: 'Stock adjustments' },
];

export const TENDER_SYSTEM_KEYS = ['cash', 'bank', 'card_clearing', 'wallet_clearing'];

// ---- Number / label helpers ----

export function r2(value: number): number {
  const n = Number(value) || 0;
  const rounded = Math.round((n + (n >= 0 ? Number.EPSILON : -Number.EPSILON)) * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

export function toNumber(value: string): number {
  const n = Number(String(value).replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : 0;
}

export function entryTypeLabel(entryType: string): string {
  return ENTRY_TYPE_LABELS[entryType] ?? entryType.replace(/_/g, ' ');
}

export function entryTypeBadgeClass(entryType: string): string {
  if (entryType === 'sale') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (entryType === 'purchase') return 'bg-sky-50 text-sky-700 border-sky-200';
  if (entryType === 'expense') return 'bg-amber-50 text-amber-700 border-amber-200';
  if (entryType.startsWith('sale_') || entryType.startsWith('purchase_')) {
    return 'bg-rose-50 text-rose-700 border-rose-200';
  }
  if (entryType === 'receipt' || entryType === 'payment') {
    return 'bg-teal-50 text-teal-700 border-teal-200';
  }
  if (entryType === 'opening' || entryType === 'adjustment') {
    return 'bg-violet-50 text-violet-700 border-violet-200';
  }
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

export function accountTypeShortLabel(type: AccountType): string {
  switch (type) {
    case 'asset':
      return 'Asset';
    case 'liability':
      return 'Liability';
    case 'equity':
      return 'Equity';
    case 'income':
      return 'Income';
    default:
      return 'Expense';
  }
}

export function typeBadgeClass(type: AccountType): string {
  switch (type) {
    case 'asset':
      return 'bg-sky-50 text-sky-700 border-sky-200';
    case 'liability':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    case 'equity':
      return 'bg-violet-50 text-violet-700 border-violet-200';
    case 'income':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    default:
      return 'bg-amber-50 text-amber-700 border-amber-200';
  }
}

export function periodLabel(from: string | null | undefined, to: string | null | undefined): string {
  if (!from && !to) return 'All time';
  return `${from ?? 'Beginning'} → ${to ?? 'Today'}`;
}

export function fyRange(): { from: string; to: string } {
  const today = new Date();
  const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const fy = fiscalYearStartBs(iso);
  const from = fy ? bsToAd(`${fy}-04-01`) || '' : '';
  return { from, to: iso };
}

// ---- Small presentational atoms ----

export function TypeBadge({ type }: { type: AccountType }) {
  return (
    <span
      className={`inline-flex px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide rounded border ${typeBadgeClass(type)}`}
    >
      {accountTypeShortLabel(type)}
    </span>
  );
}

export function BalancedBadge({ balanced, balancedText = 'Balanced', failText = 'Out of balance' }: {
  balanced: boolean;
  balancedText?: string;
  failText?: string;
}) {
  if (balanced) {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full">
        <CheckCircle2 className="w-3.5 h-3.5" />
        {balancedText}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 rounded-full">
      <AlertTriangle className="w-3.5 h-3.5" />
      {failText}
    </span>
  );
}

export function HealthCheck({ label, ok, detail }: { label: string; ok: boolean; detail: string }) {
  return (
    <div className="flex items-start gap-2.5 py-2.5">
      {ok ? (
        <CheckCircle2 className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
      ) : (
        <AlertTriangle className="w-4 h-4 text-red-600 mt-0.5 shrink-0" />
      )}
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-slate-800">{label}</p>
        <p className="text-[11px] font-mono text-slate-500 mt-0.5 break-words">{detail}</p>
      </div>
      <span
        className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
          ok ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'
        }`}
      >
        {ok ? 'OK' : 'CHECK'}
      </span>
    </div>
  );
}

export function KpiCard({ label, value, sub, tone = 'default' }: {
  label: string;
  value: string;
  sub?: ReactNode;
  tone?: 'default' | 'green' | 'red' | 'amber';
}) {
  const toneClass =
    tone === 'green'
      ? 'text-[#107c41]'
      : tone === 'red'
        ? 'text-red-700'
        : tone === 'amber'
          ? 'text-amber-700'
          : 'text-slate-900';
  return (
    <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 min-w-0">
      <p className="text-[11px] font-medium text-slate-500">{label}</p>
      <p className={`mt-1 text-lg font-bold font-mono tabular-nums truncate ${toneClass}`}>{value}</p>
      {sub !== undefined && <p className="mt-0.5 text-[11px] text-slate-400">{sub}</p>}
    </div>
  );
}

export function AccountSelect({ accounts, value, onChange, className, allowEmpty = true }: {
  accounts: AccountBalance[];
  value: string;
  onChange: (accountId: string) => void;
  className?: string;
  allowEmpty?: boolean;
}) {
  const groups = useMemoAccountGroups(accounts);
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={className}>
      {allowEmpty && <option value="">Select account…</option>}
      {groups.map((group) => (
        <optgroup key={group.type} label={ACCOUNT_TYPE_LABELS[group.type]}>
          {group.list.map((account) => (
            <option key={account.id} value={account.id}>
              {account.code} — {account.name}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

function useMemoAccountGroups(accounts: AccountBalance[]): { type: AccountType; list: AccountBalance[] }[] {
  return useMemo(() => {
    const groups = new Map<AccountType, AccountBalance[]>();
    for (const account of accounts) {
      const list = groups.get(account.type) ?? [];
      list.push(account);
      groups.set(account.type, list);
    }
    return ACCOUNT_TYPES.filter((type) => (groups.get(type)?.length ?? 0) > 0).map((type) => ({
      type,
      list: groups.get(type) ?? [],
    }));
  }, [accounts]);
}

export const INPUT_DATE =
  'px-2 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md focus:border-[#107c41] outline-none';
// Number inputs without native spinner arrows (they overlap right-aligned amounts).
export const INPUT_NUMBER =
  'px-2 py-1.5 text-xs font-mono text-right bg-white border border-slate-200 rounded-md focus:border-[#107c41] outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none';
export const INPUT_TEXT =
  'px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:border-[#107c41] outline-none';
export const INPUT_SELECT =
  'px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:border-[#107c41] outline-none max-w-[260px]';
