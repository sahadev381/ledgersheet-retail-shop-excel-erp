import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Download, Plus, Printer, RefreshCw } from 'lucide-react';
import type { CurrencyCode } from '../types/erp';
import { todayIso } from '../types/erp';
import type { AccountBalance, AccountingTab, AgingInvoiceRow, JournalEntry } from '../types/accounting';
import { fetchAccountingAccounts } from '../lib/erpService';
import { exportSheetFile } from '../lib/excelIO';
import { buildAccountingExport } from '../lib/accountingExport';
import { loadReport } from './accounting/loadReport';
import type { ReportState } from './accounting/loadReport';
import {
  ACCOUNTING_TABS,
  AccountSelect,
  INPUT_DATE,
  INPUT_SELECT,
  JOURNAL_SOURCE_FILTERS,
  TENDER_SYSTEM_KEYS,
  fyRange,
  periodLabel,
} from './accounting/shared';
import {
  BalanceSheetView,
  OverviewView,
  ProfitLossView,
  TrialBalanceView,
} from './accounting/StatementsViews';
import {
  AccountsView,
  AgingView,
  JournalBookView,
  LedgerView,
  LedgerTableView,
  StockValuationView,
} from './accounting/BookViews';
import { JournalEntryModal } from './accounting/JournalEntryModal';
import { SettlementModal } from './accounting/SettlementModal';

interface AccountingSheetProps {
  currency: CurrencyCode;
  shopName: string;
  /** Refreshes workbook arrays (sales/purchases paid/due statuses) without unmounting this sheet. */
  onDataChanged: () => Promise<void> | void;
  notify: (message: string) => void;
}

const SMALL_BTN =
  'px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 bg-white border border-slate-200 hover:bg-slate-100 rounded-md whitespace-nowrap';

function Phase3View({ tab, data, currency }: { tab: AccountingTab; data: any; currency: CurrencyCode }) {
  const money = (n: number) => `NRS ${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (tab === 'vat-return') {
    return (
      <div className="p-4 space-y-3">
        <div className="text-sm font-semibold text-slate-900">VAT Return — {data.periodLabel}</div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
          {[
            ['Taxable sales', data.sales?.netTaxableSales],
            ['Output VAT', data.sales?.netOutputVat],
            ['Eligible input VAT', data.purchases?.netInputVat],
            ['Net VAT payable', data.netVatPayable],
          ].map(([label, value]) => (
            <div key={String(label)} className="border border-slate-200 rounded-md p-3">
              <div className="text-slate-500">{label}</div>
              <div className="mt-1 font-semibold text-slate-900">{money(Number(value) || 0)} {currency}</div>
            </div>
          ))}
        </div>
        <div className="text-[11px] text-slate-600">
          GL tie: {data.gl?.tiesToGl ? 'Balanced — report ties to GL' : `Difference output ${money(data.gl?.outputDifference || 0)}, input ${money(data.gl?.inputDifference || 0)}`}
        </div>
      </div>
    );
  }
  if (tab === 'sales-register' || tab === 'purchase-register') {
    const rows = tab === 'sales-register' ? data.rows ?? [] : data.rows ?? [];
    const totals = data.totals ?? {};
    return (
      <div className="p-4">
        <div className="text-sm font-semibold mb-3">{tab === 'sales-register' ? 'Sales Register' : 'Purchase Register'} · {rows.length} rows</div>
        <div className="overflow-auto border border-slate-200 rounded-md">
          <table className="w-full text-xs">
            <thead className="bg-slate-50"><tr><th className="text-left p-2">Document</th><th className="text-left p-2">Party</th><th className="text-right p-2">Taxable</th><th className="text-right p-2">VAT</th><th className="text-right p-2">Total</th></tr></thead>
            <tbody>{rows.map((r: any) => <tr key={r.id} className="border-t"><td className="p-2 font-mono">{r.invoiceNo || r.poNo}</td><td className="p-2">{r.customerName || r.supplierName}</td><td className="p-2 text-right">{money(r.taxableAmount ?? 0)}</td><td className="p-2 text-right">{money(r.vatAmount ?? 0)}</td><td className="p-2 text-right">{money(r.totalAmount ?? r.totalCost ?? 0)}</td></tr>)}</tbody>
          </table>
        </div>
        <div className="mt-3 text-xs text-slate-600">{tab === 'sales-register' ? `Output VAT ${money(totals.outputVat || 0)} · Taxable sales ${money(totals.taxableSales || 0)}` : `Eligible input VAT ${money(totals.inputVatEligible || 0)} · Taxable purchases ${money(totals.taxablePurchases || 0)}`}</div>
      </div>
    );
  }
  if (tab === 'tds') {
    const rows = data.rows ?? [];
    return (
      <div className="p-4">
        <div className="text-sm font-semibold mb-3">TDS Register · {money(data.totalTds || 0)}</div>
        <div className="overflow-auto border border-slate-200 rounded-md">
          <table className="w-full text-xs"><thead className="bg-slate-50"><tr><th className="text-left p-2">Ref</th><th className="text-left p-2">Vendor</th><th className="text-right p-2">Gross</th><th className="text-right p-2">TDS</th><th className="text-right p-2">Net</th></tr></thead>
            <tbody>{rows.map((r: any) => <tr key={r.id} className="border-t"><td className="p-2 font-mono">{r.refNo}</td><td className="p-2">{r.vendorName || r.description}</td><td className="p-2 text-right">{money(r.grossAmount)}</td><td className="p-2 text-right">{money(r.tdsAmount)}</td><td className="p-2 text-right">{money(r.netPaid)}</td></tr>)}</tbody>
          </table>
        </div>
      </div>
    );
  }
  if (tab === 'tax-config') {
    const sections = data.sections ?? [];
    return (
      <div className="p-4">
        <div className="text-sm font-semibold mb-3">TDS Sections · FY {data.fiscalYearLabel || data.fiscalYear}</div>
        <div className="grid gap-2">{sections.map((s: any) => <div key={s.id} className="border border-slate-200 rounded-md p-3 text-xs"><span className="font-medium">{s.label}</span><span className="float-right">{s.rate}% · {s.payeeType}</span></div>)}</div>
      </div>
    );
  }
  if (tab === 'notes') {
    const cn = data.sales?.creditNotes ?? [];
    const dn = data.purchases?.debitNotes ?? [];
    return (
      <div className="p-4 space-y-4 text-xs">
        <div><div className="font-semibold mb-2">Credit Notes</div>{cn.length ? cn.map((n: any) => <div key={n.id} className="border-b py-2"><b>{n.noteNo}</b> · {n.originalInvoiceNo} · {money(n.totalAmount)}</div>) : <div className="text-slate-500">No credit notes in period</div>}</div>
        <div><div className="font-semibold mb-2">Debit Notes</div>{dn.length ? dn.map((n: any) => <div key={n.id} className="border-b py-2"><b>{n.noteNo}</b> · {n.originalPoNo} · {money(n.totalAmount)}</div>) : <div className="text-slate-500">No debit notes in period</div>}</div>
      </div>
    );
  }
  return <div className="p-4 text-xs text-slate-500">Phase 3 report</div>;
}

export function AccountingSheet({ currency, shopName, onDataChanged, notify }: AccountingSheetProps) {
  const [tab, setTab] = useState<AccountingTab>('overview');
  const [refreshKey, setRefreshKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<ReportState | null>(null);
  const [accounts, setAccounts] = useState<AccountBalance[]>([]);

  // Shared report filters
  const [rangeFrom, setRangeFrom] = useState('');
  const [rangeTo, setRangeTo] = useState('');
  const [asOf, setAsOf] = useState(todayIso());
  const [ledgerAccountId, setLedgerAccountId] = useState('acc_1000');
  const [cashAccountId, setCashAccountId] = useState('acc_1000');
  const [journalSource, setJournalSource] = useState('');
  const [agingParty, setAgingParty] = useState<'customer' | 'supplier'>('customer');

  // Modal state
  const [manualOpen, setManualOpen] = useState(false);
  const [settle, setSettle] = useState<{ kind: 'customer' | 'supplier'; invoice: AgingInvoiceRow } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    loadReport(tab, { from: rangeFrom, to: rangeTo, asOf, ledgerAccountId, cashAccountId, journalSource, agingParty })
      .then(({ report: next, accounts: nextAccounts }) => {
        if (cancelled) return;
        setReport(next);
        if (nextAccounts) setAccounts(nextAccounts);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Unable to load accounting report.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, refreshKey, rangeFrom, rangeTo, asOf, ledgerAccountId, cashAccountId, journalSource, agingParty]);

  const activeTabLabel = ACCOUNTING_TABS.find((item) => item.id === tab)?.label ?? 'Accounting';

  const printPeriod = useMemo(() => {
    if (!report) return '';
    switch (report.tab) {
      case 'overview':
        return `P&L ${periodLabel(report.data.profitLoss.from, report.data.profitLoss.to)} · Balance sheet as of ${report.data.asOf}`;
      case 'profit-loss':
        return `Period: ${periodLabel(report.data.from, report.data.to)}`;
      case 'trial-balance':
      case 'balance-sheet':
      case 'stock':
        return `As of ${report.data.asOf ?? 'all dates'}`;
      case 'journal':
        return `Period: ${periodLabel(rangeFrom || null, rangeTo || null)}`;
      case 'ledger':
      case 'cash-book':
        return `${report.data.account.code} ${report.data.account.name} · Period: ${periodLabel(
          report.data.from,
          report.data.to
        )}`;
      case 'aging':
        return `${report.data.partyType === 'customer' ? 'Receivables' : 'Payables'} as of ${report.data.asOf}`;
      case 'accounts':
        return `As of ${asOf || 'all dates'}`;
    }
  }, [report, rangeFrom, rangeTo, asOf]);

  const selectTab = (next: AccountingTab) => {
    setTab(next);
    setError(null);
  };

  const handleExport = (format: 'xlsx' | 'csv') => {
    if (!report) return;
    const data = buildAccountingExport(report);
    exportSheetFile(data.name, data.headers, data.rows, format);
  };

  const openManual = async () => {
    if (accounts.length === 0) {
      try {
        setAccounts(await fetchAccountingAccounts());
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load accounts.');
        return;
      }
    }
    setManualOpen(true);
  };

  const handleManualSaved = (entry: JournalEntry) => {
    setManualOpen(false);
    notify(`Posted journal voucher ${entry.voucherNo}.`);
    setRefreshKey((k) => k + 1);
  };

  const handleSettled = async (message: string) => {
    setSettle(null);
    notify(message);
    try {
      await onDataChanged();
    } finally {
      setRefreshKey((k) => k + 1);
    }
  };

  const asOfControl = (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-[11px] font-medium text-slate-500">As of</span>
      <input
        type="date"
        value={asOf}
        onChange={(e) => setAsOf(e.target.value)}
        className={INPUT_DATE}
        aria-label="As of date"
      />
      {asOf ? (
        <button type="button" onClick={() => setAsOf('')} className={SMALL_BTN}>
          All dates
        </button>
      ) : (
        <span className="text-[11px] text-slate-400">All dates</span>
      )}
      {asOf !== todayIso() && (
        <button type="button" onClick={() => setAsOf(todayIso())} className={SMALL_BTN}>
          Today
        </button>
      )}
    </div>
  );

  const rangeControls = (withPresets = false) => (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-[11px] font-medium text-slate-500">From</span>
      <input
        type="date"
        value={rangeFrom}
        onChange={(e) => setRangeFrom(e.target.value)}
        className={INPUT_DATE}
        aria-label="From date"
      />
      <span className="text-[11px] font-medium text-slate-500">To</span>
      <input
        type="date"
        value={rangeTo}
        onChange={(e) => setRangeTo(e.target.value)}
        className={INPUT_DATE}
        aria-label="To date"
      />
      {withPresets && (
        <>
          <button
            type="button"
            onClick={() => {
              const range = fyRange();
              setRangeFrom(range.from);
              setRangeTo(range.to);
            }}
            className={SMALL_BTN}
          >
            This FY
          </button>
          <button
            type="button"
            onClick={() => {
              const now = new Date();
              const first = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
              setRangeFrom(first);
              setRangeTo(todayIso());
            }}
            className={SMALL_BTN}
          >
            This Month
          </button>
          <button
            type="button"
            onClick={() => {
              setRangeFrom('');
              setRangeTo('');
            }}
            className={SMALL_BTN}
          >
            All Time
          </button>
        </>
      )}
      {(rangeFrom || rangeTo) && !withPresets && (
        <button
          type="button"
          onClick={() => {
            setRangeFrom('');
            setRangeTo('');
          }}
          className={SMALL_BTN}
        >
          Clear
        </button>
      )}
    </div>
  );

  const tenderAccounts = accounts.filter((account) => TENDER_SYSTEM_KEYS.includes(account.systemKey));

  const renderFilters = () => {
    switch (tab) {
      case 'overview':
        return (
          <>
            {rangeControls(false)}
            {asOfControl}
            <span className="text-[11px] text-slate-400">
              P&amp;L uses From/To (blank = current FY) · health checks use As of
            </span>
          </>
        );
      case 'trial-balance':
      case 'balance-sheet':
      case 'stock':
      case 'accounts':
        return asOfControl;
      case 'profit-loss':
        return rangeControls(true);
      case 'journal':
        return (
          <>
            {rangeControls(false)}
            <select
              value={journalSource}
              onChange={(e) => setJournalSource(e.target.value)}
              className={INPUT_SELECT}
              aria-label="Source filter"
            >
              {JOURNAL_SOURCE_FILTERS.map((source) => (
                <option key={source.value} value={source.value}>
                  {source.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                void openManual();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] rounded-md whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              New Journal Entry
            </button>
          </>
        );
      case 'ledger':
        return (
          <>
            <span className="text-[11px] font-medium text-slate-500">Account</span>
            <AccountSelect
              accounts={accounts}
              value={ledgerAccountId}
              onChange={setLedgerAccountId}
              className={INPUT_SELECT}
              allowEmpty={false}
            />
            {rangeControls(false)}
          </>
        );
      case 'cash-book':
        return (
          <>
            <span className="text-[11px] font-medium text-slate-500">Account</span>
            <AccountSelect
              accounts={tenderAccounts}
              value={cashAccountId}
              onChange={setCashAccountId}
              className={INPUT_SELECT}
              allowEmpty={false}
            />
            {rangeControls(false)}
          </>
        );
      case 'aging':
        return (
          <>
            <div className="inline-flex items-center p-0.5 bg-slate-200/70 rounded-md text-xs">
              <button
                type="button"
                onClick={() => setAgingParty('customer')}
                className={`px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                  agingParty === 'customer' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Customers (AR)
              </button>
              <button
                type="button"
                onClick={() => setAgingParty('supplier')}
                className={`px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                  agingParty === 'supplier' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Suppliers (AP)
              </button>
            </div>
            {asOfControl}
          </>
        );
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-slate-50/60 ls-scrollbar-safe">
      {/* Toolbar */}
      <div className="no-print px-4 pt-3 pb-2.5 bg-slate-50 border-b border-slate-200 space-y-2.5 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 rounded-md text-xs max-w-full overflow-x-auto">
            {ACCOUNTING_TABS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => selectTab(item.id)}
                className={`px-2.5 py-1.5 rounded font-medium transition-colors whitespace-nowrap ${
                  tab === item.id ? 'bg-white text-[#107c41] shadow-sm font-semibold' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setRefreshKey((k) => k + 1)}
              title="Refresh report"
              aria-label="Refresh report"
              className="p-1.5 text-slate-500 hover:text-slate-900 bg-white border border-slate-200 hover:bg-slate-100 rounded-md"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => handleExport('csv')}
              disabled={!report}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-40 rounded-md"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
            <button
              type="button"
              onClick={() => handleExport('xlsx')}
              disabled={!report}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-40 rounded-md"
            >
              <Download className="w-3.5 h-3.5" />
              Excel
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] rounded-md"
            >
              <Printer className="w-3.5 h-3.5" />
              Print
            </button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">{renderFilters()}</div>
      </div>

      {/* Print header */}
      <div className="hidden print:block px-6 pt-5 pb-3 border-b border-slate-300 bg-white">
        <h1 className="text-lg font-bold text-slate-900">
          {shopName} — {activeTabLabel}
        </h1>
        <p className="text-xs text-slate-600 font-mono mt-0.5">{printPeriod}</p>
      </div>

      {/* Report body */}
      <div className="flex-1 min-h-0 overflow-auto">
        {error ? (
          <div className="m-4 p-4 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700 flex flex-wrap items-center justify-between gap-3">
            <span className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-px" />
              {error}
            </span>
            <button
              type="button"
              onClick={() => setRefreshKey((k) => k + 1)}
              className="px-2.5 py-1 text-[11px] font-semibold text-red-700 bg-white border border-red-200 hover:bg-red-100 rounded-md"
            >
              Retry
            </button>
          </div>
        ) : !report || report.tab !== tab ? (
          <div className="h-full flex items-center justify-center p-10 text-xs text-slate-500">
            Loading {activeTabLabel}…
          </div>
        ) : report.tab === 'overview' ? (
          <OverviewView summary={report.data} currency={currency} onNavigate={selectTab} />
        ) : report.tab === 'trial-balance' ? (
          <TrialBalanceView report={report.data} currency={currency} />
        ) : report.tab === 'profit-loss' ? (
          <ProfitLossView report={report.data} currency={currency} />
        ) : report.tab === 'balance-sheet' ? (
          <BalanceSheetView report={report.data} currency={currency} />
        ) : report.tab === 'journal' ? (
          <JournalBookView
            entries={report.data}
            currency={currency}
            onNew={() => {
              void openManual();
            }}
          />
        ) : report.tab === 'ledger' ? (
          <LedgerView report={report.data} currency={currency} />
        ) : report.tab === 'cash-book' ? (
          <LedgerTableView
            report={report.data}
            currency={currency}
            debitLabel="Receipts"
            creditLabel="Payments"
          />
        ) : report.tab === 'aging' ? (
          <AgingView
            report={report.data}
            currency={currency}
            onSettle={(kind, invoice) => setSettle({ kind, invoice })}
          />
        ) : report.tab === 'stock' ? (
          <StockValuationView report={report.data} currency={currency} />
        ) : report.tab === 'sales-register' || report.tab === 'purchase-register' || report.tab === 'vat-return' || report.tab === 'notes' || report.tab === 'tds' || report.tab === 'tax-config' ? (
          <Phase3View tab={report.tab} data={report.data} currency={currency} />
        ) : (
          <AccountsView accounts={report.data} currency={currency} />
        )}
      </div>

      {manualOpen && (
        <JournalEntryModal
          accounts={accounts}
          currency={currency}
          onClose={() => setManualOpen(false)}
          onSaved={handleManualSaved}
        />
      )}

      {settle && (
        <SettlementModal
          kind={settle.kind}
          invoice={settle.invoice}
          currency={currency}
          onClose={() => setSettle(null)}
          onSaved={handleSettled}
        />
      )}
    </div>
  );
}
