import { useState } from 'react';
import { HandCoins, Plus } from 'lucide-react';
import type { CurrencyCode } from '../../types/erp';
import { formatMoney } from '../../types/erp';
import type {
  Account,
  AccountBalance,
  AgingInvoiceRow,
  AgingReport,
  JournalEntry,
  LedgerReport,
  LedgerRow,
  StockValuationReport,
} from '../../types/accounting';
import { AGING_BUCKETS } from '../../types/accounting';
import {
  BalancedBadge,
  KpiCard,
  TypeBadge,
  entryTypeBadgeClass,
  entryTypeLabel,
  periodLabel,
  r2,
} from './shared';

function money(value: number, currency: CurrencyCode): string {
  return formatMoney(value, currency);
}

// ---- Journal book ----

export function JournalBookView({
  entries,
  currency,
  onNew,
}: {
  entries: JournalEntry[];
  currency: CurrencyCode;
  onNew: () => void;
}) {
  if (entries.length === 0) {
    return (
      <div className="p-4">
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-10 text-center">
          <p className="text-sm font-semibold text-slate-800">No journal entries in this filter</p>
          <p className="mt-1 text-xs text-slate-500">
            Every sale, purchase, expense, receipt and opening stock posts a balanced voucher automatically. You can also
            post a manual adjustment.
          </p>
          <button
            type="button"
            onClick={onNew}
            className="no-print mt-4 inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] rounded-md"
          >
            <Plus className="w-3.5 h-3.5" />
            New Journal Entry
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="p-4 space-y-2.5 overflow-auto">
      {entries.map((entry) => (
        <article key={entry.id} className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <header className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-mono text-xs font-bold text-slate-900">{entry.voucherNo}</span>
            <span className="font-mono text-[11px] text-slate-500">
              {entry.dateAd} · {entry.dateBs} BS
            </span>
            <span
              className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border ${entryTypeBadgeClass(entry.entryType)}`}
            >
              {entryTypeLabel(entry.entryType)}
            </span>
            {entry.isReversal && (
              <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-[10px] font-semibold text-amber-700">
                Reversal
              </span>
            )}
            <span className="text-xs text-slate-700 min-w-0 flex-1 truncate" title={entry.narration}>
              {entry.narration}
            </span>
            <span className="font-mono text-xs font-semibold tabular-nums text-slate-900">
              {money(entry.totalDebit, currency)}
            </span>
          </header>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-xs">
              <thead className="text-[10px] uppercase tracking-wide text-slate-400 border-b border-slate-100">
                <tr>
                  <th className="w-8 pl-3 py-1.5 text-left font-semibold">#</th>
                  <th className="w-16 px-2 py-1.5 text-left font-semibold">Code</th>
                  <th className="px-2 py-1.5 text-left font-semibold">Account / Particulars</th>
                  <th className="w-32 px-3 py-1.5 text-right font-semibold">Debit</th>
                  <th className="w-32 px-3 py-1.5 text-right font-semibold">Credit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {entry.lines.map((line, idx) => (
                  <tr key={line.id ?? `${entry.id}-${idx}`} className="align-top">
                    <td className="pl-3 pr-2 py-1.5 font-mono text-[10px] text-slate-400">{line.lineNo ?? ''}</td>
                    <td className="px-2 py-1.5 font-mono text-[11px] text-slate-500">{line.accountCode}</td>
                    <td className="px-2 py-1.5 text-slate-800">
                      {line.accountName}
                      {line.partyId && <span className="text-slate-400"> · {line.partyId}</span>}
                      {line.narration && <span className="block text-[10px] text-slate-400">{line.narration}</span>}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                      {line.debit > 0 ? money(line.debit, currency) : ''}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                      {line.credit > 0 ? money(line.credit, currency) : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </article>
      ))}
    </div>
  );
}

// ---- Ledger / cash book ----

interface LedgerLike {
  account: Account;
  from: string | null;
  to: string | null;
  openingBalance: number;
  rows: LedgerRow[];
  closingBalance: number;
}

export function LedgerTableView({
  report,
  currency,
  debitLabel = 'Debit',
  creditLabel = 'Credit',
}: {
  report: LedgerLike;
  currency: CurrencyCode;
  debitLabel?: string;
  creditLabel?: string;
}) {
  const totalDebit = r2(report.rows.reduce((acc, row) => acc + row.debit, 0));
  const totalCredit = r2(report.rows.reduce((acc, row) => acc + row.credit, 0));
  return (
    <div className="p-4 overflow-auto">
      <div className="max-w-6xl mx-auto bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <span className="font-mono text-xs text-slate-500">{report.account.code}</span>
              {report.account.name}
              <TypeBadge type={report.account.type} />
            </h2>
            <p className="text-[11px] text-slate-500">
              Period: {periodLabel(report.from, report.to)} · Opening {money(report.openingBalance, currency)}
            </p>
          </div>
          <div className="text-right">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Closing Balance</p>
            <p
              className={`text-base font-bold font-mono tabular-nums ${
                report.closingBalance < 0 ? 'text-red-700' : 'text-slate-900'
              }`}
            >
              {money(report.closingBalance, currency)}
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-[13px]">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
              <tr>
                <th className="w-32 px-3 py-2 border-r border-slate-200 text-left font-semibold">Date</th>
                <th className="w-28 px-3 py-2 border-r border-slate-200 text-left font-semibold">Voucher</th>
                <th className="w-24 px-3 py-2 border-r border-slate-200 text-left font-semibold">Type</th>
                <th className="px-3 py-2 border-r border-slate-200 text-left font-semibold">Particulars</th>
                <th className="w-36 px-3 py-2 border-r border-slate-200 text-right font-semibold">{debitLabel}</th>
                <th className="w-36 px-3 py-2 border-r border-slate-200 text-right font-semibold">{creditLabel}</th>
                <th className="w-36 px-3 py-2 text-right font-semibold">Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              <tr className="h-9 bg-slate-50/60">
                <td colSpan={4} className="px-3 py-1.5 text-xs font-semibold text-slate-500">
                  Opening Balance
                </td>
                <td className="px-3 py-1.5 border-r border-slate-100" />
                <td className="px-3 py-1.5 border-r border-slate-100" />
                <td className="px-3 py-1.5 text-right font-mono tabular-nums text-xs font-semibold text-slate-700 whitespace-nowrap">
                  {money(report.openingBalance, currency)}
                </td>
              </tr>
              {report.rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-8 text-center text-xs italic text-slate-400">
                    No transactions posted to this account in the selected period.
                  </td>
                </tr>
              ) : (
                report.rows.map((row, idx) => (
                  <tr key={`${row.entryId}-${idx}`} className="h-9 hover:bg-slate-50/70">
                    <td className="px-3 py-1.5 border-r border-slate-100 font-mono text-[11px] text-slate-700 whitespace-nowrap">
                      {row.dateAd}
                      <span className="block text-[10px] text-slate-400">{row.dateBs} BS</span>
                    </td>
                    <td className="px-3 py-1.5 border-r border-slate-100 font-mono text-[11px] text-slate-800 whitespace-nowrap">
                      {row.voucherNo}
                    </td>
                    <td className="px-3 py-1.5 border-r border-slate-100">
                      <span
                        className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border ${entryTypeBadgeClass(row.entryType)}`}
                      >
                        {entryTypeLabel(row.entryType)}
                      </span>
                    </td>
                    <td className="px-3 py-1.5 border-r border-slate-100 text-slate-700 max-w-[320px]">
                      <span className="block truncate" title={row.narration}>
                        {row.narration || '—'}
                      </span>
                    </td>
                    <td className="px-3 py-1.5 border-r border-slate-100 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                      {row.debit > 0 ? money(row.debit, currency) : '—'}
                    </td>
                    <td className="px-3 py-1.5 border-r border-slate-100 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                      {row.credit > 0 ? money(row.credit, currency) : '—'}
                    </td>
                    <td
                      className={`px-3 py-1.5 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                        row.balance < 0 ? 'text-red-700' : 'text-slate-900'
                      }`}
                    >
                      {money(row.balance, currency)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-semibold text-xs">
              <tr className="h-9">
                <td colSpan={4} className="px-3 py-1.5 border-r border-slate-200 text-slate-700">
                  Totals ({report.rows.length} entries)
                </td>
                <td className="px-3 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                  {money(totalDebit, currency)}
                </td>
                <td className="px-3 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                  {money(totalCredit, currency)}
                </td>
                <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                  {money(report.closingBalance, currency)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
}

export function LedgerView({ report, currency }: { report: LedgerReport; currency: CurrencyCode }) {
  return <LedgerTableView report={report} currency={currency} />;
}

// ---- AR / AP aging ----

export function AgingView({
  report,
  currency,
  onSettle,
}: {
  report: AgingReport;
  currency: CurrencyCode;
  onSettle: (kind: 'customer' | 'supplier', invoice: AgingInvoiceRow) => void;
}) {
  const isCustomer = report.partyType === 'customer';
  const delta = r2(report.controlAccountBalance - report.total);
  const tied = Math.abs(delta) < 0.005;
  return (
    <div className="p-4 space-y-4 overflow-auto">
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {AGING_BUCKETS.map((bucket) => (
          <KpiCard
            key={bucket}
            label={bucket === '90+' ? '90+ days' : `${bucket} days`}
            value={money(report.buckets[bucket], currency)}
            sub={`${report.invoices.filter((inv) => inv.bucket === bucket).length} invoices`}
          />
        ))}
        <div className="bg-slate-900 text-white rounded-lg px-4 py-3 min-w-0">
          <p className="text-[11px] font-medium text-slate-300">Total Outstanding</p>
          <p className="mt-1 text-lg font-bold font-mono tabular-nums truncate">{money(report.total, currency)}</p>
          <p className="mt-0.5 text-[11px] text-slate-400">{isCustomer ? 'Receivables' : 'Payables'} as of {report.asOf}</p>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-slate-600">
          <span className="font-semibold text-slate-800">{isCustomer ? 'AR control account' : 'AP control account'}</span>
          <span className="ml-2 font-mono tabular-nums">{money(report.controlAccountBalance, currency)}</span>
          <span className="mx-2 text-slate-300">·</span>
          <span>Aging total</span>
          <span className="ml-2 font-mono tabular-nums">{money(report.total, currency)}</span>
          {!tied && (
            <span className="ml-2 font-mono tabular-nums text-red-700">· Diff {money(delta, currency)}</span>
          )}
        </div>
        <BalancedBadge balanced={tied} balancedText="Ties to control account" failText="Control account mismatch" />
      </div>

      {report.parties.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">
              {isCustomer ? 'Customers' : 'Suppliers'} by Aging Bucket
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-[13px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="px-3 py-2 border-r border-slate-200 text-left font-semibold">
                    {isCustomer ? 'Customer' : 'Supplier'}
                  </th>
                  <th className="w-20 px-3 py-2 border-r border-slate-200 text-right font-semibold">Invoices</th>
                  {AGING_BUCKETS.map((bucket) => (
                    <th key={bucket} className="w-32 px-3 py-2 border-r border-slate-200 text-right font-semibold">
                      {bucket}
                    </th>
                  ))}
                  <th className="w-36 px-3 py-2 text-right font-semibold">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.parties.map((party) => (
                  <tr key={party.partyName} className="h-9 hover:bg-slate-50/70">
                    <td className="px-3 py-1.5 border-r border-slate-100 text-slate-800">{party.partyName}</td>
                    <td className="px-3 py-1.5 border-r border-slate-100 text-right font-mono text-xs text-slate-500">
                      {party.invoiceCount}
                    </td>
                    {AGING_BUCKETS.map((bucket) => (
                      <td
                        key={bucket}
                        className="px-3 py-1.5 border-r border-slate-100 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap"
                      >
                        {party.buckets[bucket] > 0 ? money(party.buckets[bucket], currency) : '—'}
                      </td>
                    ))}
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                      {money(party.total, currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">
            Outstanding {isCustomer ? 'Customer Invoices' : 'Supplier Bills'}
          </h3>
          <span className="text-[11px] text-slate-400">{report.invoices.length} documents</span>
        </div>
        {report.invoices.length === 0 ? (
          <div className="px-4 py-10 text-center">
            <p className="text-sm font-semibold text-slate-800">
              No outstanding {isCustomer ? 'receivables' : 'payables'} as of {report.asOf}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {isCustomer
                ? 'Credit sales (Pending / Partial) appear here until fully received.'
                : 'Received purchases marked Unpaid or Partial appear here until fully paid.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[840px] text-[13px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="px-3 py-2 border-r border-slate-200 text-left font-semibold">Doc No</th>
                  <th className="w-28 px-3 py-2 border-r border-slate-200 text-left font-semibold">Date</th>
                  <th className="px-3 py-2 border-r border-slate-200 text-left font-semibold">
                    {isCustomer ? 'Customer' : 'Supplier'}
                  </th>
                  <th className="w-32 px-3 py-2 border-r border-slate-200 text-right font-semibold">Total</th>
                  <th className="w-32 px-3 py-2 border-r border-slate-200 text-right font-semibold">Paid</th>
                  <th className="w-32 px-3 py-2 border-r border-slate-200 text-right font-semibold">Due</th>
                  <th className="w-20 px-3 py-2 border-r border-slate-200 text-right font-semibold">Days</th>
                  <th className="w-24 px-3 py-2 border-r border-slate-200 text-center font-semibold">Bucket</th>
                  <th className="no-print w-28 px-3 py-2 text-center font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.invoices.map((invoice) => (
                  <tr key={invoice.id} className="h-10 hover:bg-slate-50/70">
                    <td className="px-3 py-1.5 border-r border-slate-100 font-mono text-xs text-slate-800 whitespace-nowrap">
                      {invoice.docNo}
                    </td>
                    <td className="px-3 py-1.5 border-r border-slate-100 font-mono text-xs text-slate-600 whitespace-nowrap">
                      {invoice.date}
                    </td>
                    <td className="px-3 py-1.5 border-r border-slate-100 text-slate-800 max-w-[200px] truncate">
                      {invoice.partyName}
                    </td>
                    <td className="px-3 py-1.5 border-r border-slate-100 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {money(invoice.total, currency)}
                    </td>
                    <td className="px-3 py-1.5 border-r border-slate-100 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {money(invoice.paid, currency)}
                    </td>
                    <td className="px-3 py-1.5 border-r border-slate-100 text-right font-mono tabular-nums font-semibold text-amber-800 whitespace-nowrap">
                      {money(invoice.due, currency)}
                    </td>
                    <td className="px-3 py-1.5 border-r border-slate-100 text-right font-mono tabular-nums text-slate-600">
                      {invoice.days}
                    </td>
                    <td className="px-3 py-1.5 border-r border-slate-100 text-center text-xs text-slate-600">{invoice.bucket}</td>
                    <td className="no-print px-3 py-1.5 text-center">
                      <button
                        type="button"
                        onClick={() => onSettle(report.partyType, invoice)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border border-[#107c41]/30 text-[#107c41] hover:bg-[#e6f4ec] whitespace-nowrap"
                      >
                        <HandCoins className="w-3 h-3" />
                        {isCustomer ? 'Receive' : 'Pay'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

// ---- Stock valuation ----

export function StockValuationView({
  report,
  currency,
}: {
  report: StockValuationReport;
  currency: CurrencyCode;
}) {
  const tied = Math.abs(report.delta) < 0.005;
  return (
    <div className="p-4 space-y-4 overflow-auto">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <KpiCard label="Stock Value (weighted average)" value={money(report.totalValue, currency)} sub={`As of ${report.asOf ?? 'all dates'}`} />
        <KpiCard label="Inventory GL Balance" value={money(report.glInventoryBalance, currency)} sub="Account 1200 · Inventory" />
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 min-w-0">
          <p className="text-[11px] font-medium text-slate-500">GL vs Stock Ledger Difference</p>
          <p className={`mt-1 text-lg font-bold font-mono tabular-nums truncate ${tied ? 'text-[#107c41]' : 'text-red-700'}`}>
            {money(report.delta, currency)}
          </p>
          <div className="mt-1">
            <BalancedBadge balanced={tied} balancedText="Tied to GL" failText="Mismatch" />
          </div>
        </div>
        <KpiCard label="Total Units in Stock" value={Number(report.totalQty.toFixed(2)).toLocaleString('en-IN')} sub={`${report.rows.length} SKUs with stock`} />
      </div>

      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200">
          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">Inventory Valuation — Weighted Average</h3>
        </div>
        {report.rows.length === 0 ? (
          <div className="px-4 py-10 text-center">
            <p className="text-sm font-semibold text-slate-800">No stock on hand</p>
            <p className="mt-1 text-xs text-slate-500">Add products with opening stock or receive a purchase to build inventory.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-[13px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="w-28 px-3 py-2 border-r border-slate-200 text-left font-semibold">SKU</th>
                  <th className="px-3 py-2 border-r border-slate-200 text-left font-semibold">Product</th>
                  <th className="w-32 px-3 py-2 border-r border-slate-200 text-left font-semibold">Category</th>
                  <th className="w-16 px-3 py-2 border-r border-slate-200 text-left font-semibold">Unit</th>
                  <th className="w-24 px-3 py-2 border-r border-slate-200 text-right font-semibold">Qty</th>
                  <th className="w-32 px-3 py-2 border-r border-slate-200 text-right font-semibold">Avg Cost</th>
                  <th className="w-36 px-3 py-2 border-r border-slate-200 text-right font-semibold">Stock Value</th>
                  <th className="w-32 px-3 py-2 text-right font-semibold">Product Master Qty</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.rows.map((row) => {
                  const mismatch = Math.abs(row.productStockQty - row.balanceQty) > 0.005;
                  return (
                    <tr key={row.productId} className={`h-9 hover:bg-slate-50/70 ${mismatch ? 'bg-amber-50/50' : ''}`}>
                      <td className="px-3 py-1.5 border-r border-slate-100 font-mono text-xs text-slate-600">{row.sku}</td>
                      <td className="px-3 py-1.5 border-r border-slate-100 text-slate-800">{row.productName}</td>
                      <td className="px-3 py-1.5 border-r border-slate-100 text-xs text-slate-600">{row.category}</td>
                      <td className="px-3 py-1.5 border-r border-slate-100 text-xs text-slate-600">{row.unit}</td>
                      <td className="px-3 py-1.5 border-r border-slate-100 text-right font-mono tabular-nums text-slate-800">
                        {Number(row.balanceQty.toFixed(2)).toLocaleString('en-IN')}
                      </td>
                      <td className="px-3 py-1.5 border-r border-slate-100 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {money(row.avgCost, currency)}
                      </td>
                      <td className="px-3 py-1.5 border-r border-slate-100 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {money(row.balanceValue, currency)}
                      </td>
                      <td
                        className={`px-3 py-1.5 text-right font-mono tabular-nums whitespace-nowrap ${
                          mismatch ? 'text-amber-800 font-semibold' : 'text-slate-600'
                        }`}
                        title={
                          mismatch
                            ? 'Product master stock differs from the stock ledger (e.g. legacy delete of a sale/purchase does not restock the product).'
                            : undefined
                        }
                      >
                        {Number(row.productStockQty.toFixed(2)).toLocaleString('en-IN')}
                        {mismatch && <span className="ml-1 text-[10px] font-bold">≠</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-semibold text-xs">
                <tr className="h-9">
                  <td colSpan={4} className="px-3 py-1.5 border-r border-slate-200 text-slate-700">
                    Total ({report.rows.length} SKUs)
                  </td>
                  <td className="px-3 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums text-slate-900">
                    {Number(report.totalQty.toFixed(2)).toLocaleString('en-IN')}
                  </td>
                  <td className="px-3 py-1.5 border-r border-slate-200" />
                  <td className="px-3 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                    {money(report.totalValue, currency)}
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>
      <p className="text-[11px] text-slate-400 px-1">
        Stock is valued from stock moves using the weighted-average cost method. Product master quantity can differ after legacy
        deletes (a deleted sale or purchase keeps product stock unchanged).
      </p>
    </div>
  );
}

// ---- Chart of accounts ----

const SYSTEM_KEY_LABELS: Record<string, string> = {
  cash: 'Cash',
  bank: 'Bank',
  card_clearing: 'Card clearing',
  wallet_clearing: 'Wallet clearing',
  ar: 'Receivables',
  inventory: 'Inventory',
  input_vat: 'Input VAT',
  tds_receivable: 'TDS receivable',
  fixed_assets: 'Fixed assets',
  accum_depreciation: 'Accum. depreciation',
  ap: 'Payables',
  output_vat: 'Output VAT',
  tds_payable: 'TDS payable',
  loans: 'Loans',
  accrued_expenses: 'Accrued expenses',
  capital: 'Capital',
  drawings: 'Drawings',
  retained_earnings: 'Retained earnings',
  sales: 'Sales',
  sales_zero_rated: 'Zero-rated sales',
  sales_exempt: 'Exempt sales',
  sales_returns: 'Sales returns',
  discount_received: 'Discount received',
  other_income: 'Other income',
  cogs: 'COGS',
  exp_rent: 'Rent expense',
  exp_utilities: 'Utilities expense',
  exp_payroll: 'Payroll expense',
  exp_logistics: 'Logistics expense',
  exp_marketing: 'Marketing expense',
  exp_supplies: 'Shop supplies expense',
  exp_maintenance: 'Repairs & maintenance',
  exp_depreciation: 'Depreciation expense',
  exp_other: 'Other expense',
};

export function AccountsView({
  accounts,
  currency,
}: {
  accounts: AccountBalance[];
  currency: CurrencyCode;
}) {
  const [hideZero, setHideZero] = useState(false);
  const visible = hideZero ? accounts.filter((account) => Math.abs(account.balance) > 0.005) : accounts;
  return (
    <div className="p-4 overflow-auto">
      <div className="max-w-6xl mx-auto bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Chart of Accounts</h2>
            <p className="text-[11px] text-slate-500">
              {accounts.length} accounts · system accounts auto-post from sales, purchases, expenses, stock and settlements
            </p>
          </div>
          <label className="no-print inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 cursor-pointer">
            <input
              type="checkbox"
              checked={hideZero}
              onChange={(e) => setHideZero(e.target.checked)}
              className="accent-[#107c41]"
            />
            Hide zero-balance accounts
          </label>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse text-[13px]">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
              <tr>
                <th className="w-16 px-3 py-2 border-r border-slate-200 text-left font-semibold">Code</th>
                <th className="px-3 py-2 border-r border-slate-200 text-left font-semibold">Account</th>
                <th className="w-24 px-3 py-2 border-r border-slate-200 text-left font-semibold">Type</th>
                <th className="px-3 py-2 border-r border-slate-200 text-left font-semibold">Auto-post Role</th>
                <th className="w-36 px-3 py-2 border-r border-slate-200 text-right font-semibold">Debits</th>
                <th className="w-36 px-3 py-2 border-r border-slate-200 text-right font-semibold">Credits</th>
                <th className="w-36 px-3 py-2 text-right font-semibold">Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visible.map((account) => (
                <tr key={account.id} className="h-9 hover:bg-slate-50/70">
                  <td className="px-3 py-1.5 border-r border-slate-100 font-mono text-xs text-slate-500">{account.code}</td>
                  <td className="px-3 py-1.5 border-r border-slate-100 text-slate-800">{account.name}</td>
                  <td className="px-3 py-1.5 border-r border-slate-100">
                    <TypeBadge type={account.type} />
                  </td>
                  <td className="px-3 py-1.5 border-r border-slate-100 text-xs text-slate-500">
                    {account.systemKey ? (
                      <span className="inline-flex items-center gap-1">
                        {SYSTEM_KEY_LABELS[account.systemKey] ?? account.systemKey}
                        <span className="px-1 py-px text-[9px] font-bold uppercase tracking-wide rounded bg-slate-100 text-slate-500 border border-slate-200">
                          auto
                        </span>
                      </span>
                    ) : (
                      <span className="text-slate-300">—</span>
                    )}
                  </td>
                  <td className="px-3 py-1.5 border-r border-slate-100 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                    {account.debitTotal > 0 ? money(account.debitTotal, currency) : '—'}
                  </td>
                  <td className="px-3 py-1.5 border-r border-slate-100 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                    {account.creditTotal > 0 ? money(account.creditTotal, currency) : '—'}
                  </td>
                  <td
                    className={`px-3 py-1.5 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                      account.balance < 0 ? 'text-red-700' : account.balance > 0 ? 'text-slate-900' : 'text-slate-400'
                    }`}
                  >
                    {money(account.balance, currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {visible.length === 0 && (
          <p className="px-4 py-8 text-center text-xs italic text-slate-400">No accounts match the current filter.</p>
        )}
      </div>
      <p className="max-w-6xl mx-auto mt-2 text-[11px] text-slate-400 px-1">
        Balance is shown in the account&apos;s natural sign (debit for assets &amp; expenses, credit for liabilities, equity
        &amp; income).
      </p>
    </div>
  );
}
